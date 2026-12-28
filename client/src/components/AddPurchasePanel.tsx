import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { InventoryItem } from "../types/inventory";
import { MaterialPicker } from "./MaterialPicker";
import type { MaterialChoice } from "./MaterialPicker";
import { MediaFilePreview } from "./MediaFilePreview";
import { PhotoInput } from "./PhotoInput";

interface Purchase {
  id: string;
  quantity: number;
  unitPrice: string | null;
  supplier: string | null;
  invoicePhotoUrl: string | null;
  createdAt: string;
  item: { id: string; name: string; unit: string };
  createdBy: { id: string; name: string };
}

interface PurchaseLine {
  key: number;
  choice: MaterialChoice | null;
  quantity: string;
  unitPrice: string;
  /** "Es un ítem nuevo": se crea en el Depósito al guardar la compra. */
  isNew: boolean;
  newName: string;
  newUnit: string;
  newType: "MATERIAL" | "HERRAMIENTA";
  newPhoto: File | null;
}

let nextLineKey = 1;
function newLine(): PurchaseLine {
  return {
    key: nextLineKey++,
    choice: null,
    quantity: "1",
    unitPrice: "",
    isNew: false,
    newName: "",
    newUnit: "unidad",
    newType: "MATERIAL",
    newPhoto: null,
  };
}

interface AddPurchasePanelProps {
  onDone: () => void;
  onCancel: () => void;
}

/** "Agregar compra": se compro mas de algo que ya existe. Se elige el item,
 * la cantidad, el precio y la foto de la factura; suma al Deposito sin crear
 * un item repetido. */
export function AddPurchasePanel({ onDone, onCancel }: AddPurchasePanelProps) {
  const { t } = useTranslation(["stock", "common", "inventory"]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [lines, setLines] = useState<PurchaseLine[]>(() => [newLine()]);
  const [supplier, setSupplier] = useState("");
  const [note, setNote] = useState("");
  const [invoice, setInvoice] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [recent, setRecent] = useState<Purchase[]>([]);
  const [removingId, setRemovingId] = useState<string | null>(null);

  function loadRecent() {
    apiClient
      .get<{ purchases: Purchase[] }>("/inventory/purchases", { params: { limit: 5 } })
      .then((response) => setRecent(response.data.purchases))
      .catch(() => undefined);
  }

  useEffect(() => {
    apiClient
      .get<{ items: InventoryItem[] }>("/inventory")
      .then((response) => setItems(response.data.items))
      .catch(() => undefined);
    loadRecent();
  }, []);

  /** Deshacer una compra cargada por error (resta lo que sumo). */
  async function removePurchase(purchase: Purchase) {
    if (!window.confirm(t("purchase.undoConfirm", { quantity: purchase.quantity, unit: purchase.item.unit, name: purchase.item.name }))) {
      return;
    }
    setError(null);
    setRemovingId(purchase.id);
    try {
      await apiClient.delete(`/inventory/purchases/${purchase.id}`);
      setItems((previous) =>
        previous.map((item) =>
          item.id === purchase.item.id ? { ...item, stockQuantity: item.stockQuantity - purchase.quantity } : item,
        ),
      );
      loadRecent();
      onDone();
    } catch (err) {
      setError(translateApiError(t, err));
    } finally {
      setRemovingId(null);
    }
  }

  function updateLine(key: number, patch: Partial<PurchaseLine>) {
    setLines((previous) => previous.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function chooseItem(key: number, next: MaterialChoice | null) {
    const item = items.find((candidate) => candidate.id === next?.itemId);
    // El precio de la ultima compra como punto de partida.
    updateLine(key, { choice: next, unitPrice: item?.price ? String(Number(item.price)) : "" });
  }

  const filled = lines.filter((line) => (line.isNew ? line.newName.trim() !== "" : line.choice?.itemId));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (filled.length === 0) {
      setError(t("purchase.chooseItem"));
      return;
    }
    setError(null);
    setSavedMessage(null);
    setIsSubmitting(true);
    // Los items nuevos se crean primero (en 0) y la compra les suma la
    // cantidad; si la compra falla se borran para no dejar items vacios.
    const createdIds: string[] = [];
    try {
      const itemIds: string[] = [];
      for (const line of filled) {
        if (!line.isNew) {
          itemIds.push(line.choice!.itemId!);
          continue;
        }
        const itemData = new FormData();
        itemData.append("name", line.newName.trim());
        itemData.append("type", line.newType);
        itemData.append("unit", line.newUnit.trim() || "unidad");
        itemData.append("stockQuantity", "0");
        itemData.append("price", line.unitPrice);
        if (line.newPhoto) {
          itemData.append("photo", line.newPhoto);
        }
        const created = await apiClient.post<{ item: InventoryItem }>("/inventory", itemData);
        createdIds.push(created.data.item.id);
        itemIds.push(created.data.item.id);
        setItems((previous) => [...previous, created.data.item]);
      }
      const formData = new FormData();
      formData.append(
        "lines",
        JSON.stringify(
          filled.map((line, index) => ({ itemId: itemIds[index], quantity: line.quantity, unitPrice: line.unitPrice })),
        ),
      );
      if (supplier.trim()) {
        formData.append("supplier", supplier.trim());
      }
      if (note.trim()) {
        formData.append("note", note.trim());
      }
      if (invoice) {
        formData.append("invoice", invoice);
      }
      const response = await apiClient.post<{ items: InventoryItem[] }>("/inventory/purchases", formData);
      setSavedMessage(t("purchase.savedMany", { count: filled.length }));
      const updated = new Map(response.data.items.map((item) => [item.id, item]));
      setItems((previous) => previous.map((item) => updated.get(item.id) ?? item));
      setLines([newLine()]);
      setNote("");
      setInvoice(null);
      loadRecent();
      onDone();
    } catch (err) {
      for (const id of createdIds) {
        await apiClient.delete(`/inventory/${id}`).catch(() => undefined);
      }
      setItems((previous) => previous.filter((item) => !createdIds.includes(item.id)));
      setError(translateApiError(t, err));
    } finally {
      setIsSubmitting(false);
    }
  }

  const total = filled.reduce(
    (sum, line) => (line.unitPrice !== "" && Number(line.quantity) > 0 ? sum + Number(line.quantity) * Number(line.unitPrice) : sum),
    0,
  );

  return (
    <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{t("purchase.title")}</h2>
      <p className="form-hint">{t("purchase.intro")}</p>

      <ol className="purchase-lines">
        {lines.map((line, index) => {
          const item = items.find((candidate) => candidate.id === line.choice?.itemId) ?? null;
          return (
            <li key={line.key} className="purchase-line">
              <div className="purchase-line__head">
                <span>{t("purchase.lineTitle", { number: index + 1 })}</span>
                {lines.length > 1 && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setLines((previous) => previous.filter((other) => other.key !== line.key))}
                  >
                    {t("purchase.removeLine")}
                  </button>
                )}
              </div>
              <label className="purchase-new-toggle">
                <input
                  type="checkbox"
                  checked={line.isNew}
                  onChange={(event) => updateLine(line.key, { isNew: event.target.checked, choice: null })}
                />
                {t("purchase.newItemToggle")}
              </label>
              {line.isNew ? (
                <div className="purchase-new-item">
                  <label>
                    {t("purchase.newItemName")}
                    <input
                      value={line.newName}
                      onChange={(event) => updateLine(line.key, { newName: event.target.value })}
                      maxLength={120}
                      required
                    />
                  </label>
                  <div className="purchase-row">
                    <label>
                      {t("purchase.newItemType")}
                      <select
                        value={line.newType}
                        onChange={(event) => updateLine(line.key, { newType: event.target.value as PurchaseLine["newType"] })}
                      >
                        <option value="MATERIAL">{t("itemType.MATERIAL", { ns: "inventory" })}</option>
                        <option value="HERRAMIENTA">{t("itemType.HERRAMIENTA", { ns: "inventory" })}</option>
                      </select>
                    </label>
                    <label>
                      {t("purchase.newItemUnit")}
                      <input
                        value={line.newUnit}
                        onChange={(event) => updateLine(line.key, { newUnit: event.target.value })}
                        maxLength={30}
                      />
                    </label>
                  </div>
                  <div className="photo-field">
                    <span>{t("purchase.newItemPhoto")}</span>
                    <PhotoInput key={line.newPhoto ? "with" : "without"} onChange={(file) => updateLine(line.key, { newPhoto: file })} />
                  </div>
                  {line.newPhoto && <MediaFilePreview file={line.newPhoto} />}
                </div>
              ) : (
                <MaterialPicker
                  items={items}
                  choice={line.choice}
                  onChoose={(next) => chooseItem(line.key, next)}
                  placeholder={t("purchase.searchPlaceholder")}
                  allowFreeText={false}
                />
              )}
              {item && !line.isNew && (
                <p className="form-hint">{t("purchase.currentStock", { count: item.stockQuantity, unit: item.unit })}</p>
              )}
              <div className="purchase-row">
                <label>
                  {t("purchase.quantityLabel")}
                  <input
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={line.quantity}
                    onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                    required={Boolean(line.choice) || line.isNew}
                  />
                </label>
                <label>
                  {t("purchase.unitPriceLabel")}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={line.unitPrice}
                    onChange={(event) => updateLine(line.key, { unitPrice: event.target.value })}
                  />
                </label>
              </div>
            </li>
          );
        })}
      </ol>
      <button type="button" className="purchase-add-line" onClick={() => setLines((previous) => [...previous, newLine()])}>
        {t("purchase.addLine")}
      </button>
      {total > 0 && <p className="form-hint purchase-total">{t("purchase.total", { total: total.toFixed(2) })}</p>}

      <label>
        {t("purchase.supplierLabel")}
        <input value={supplier} onChange={(event) => setSupplier(event.target.value)} maxLength={120} />
      </label>
      <label>
        {t("noteLabel")}
        <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
      </label>

      <div className="photo-field">
        <span>{t("purchase.invoiceLabel")}</span>
        <PhotoInput onChange={setInvoice} />
      </div>
      {invoice && <MediaFilePreview file={invoice} />}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {savedMessage && <p className="card-description">{savedMessage}</p>}

      <div className="form-actions">
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t("purchase.saving") : t("purchase.submit")}
        </button>
        <button type="button" onClick={onCancel}>
          {t("actions.close", { ns: "common" })}
        </button>
      </div>
      {recent.length > 0 && (
        <div className="purchase-recent">
          <h3>{t("purchase.recentTitle")}</h3>
          <ul>
            {recent.map((purchase) => (
              <li key={purchase.id}>
                <span>
                  {new Date(purchase.createdAt).toLocaleDateString(undefined, { timeZone: "America/Aruba", day: "numeric", month: "short" })}
                  {" · "}
                  <strong>
                    {purchase.quantity} {purchase.item.unit}
                  </strong>{" "}
                  {purchase.item.name}
                  {purchase.unitPrice ? ` · ${Number(purchase.unitPrice).toFixed(2)} c/u` : ""}
                  {purchase.supplier ? ` · ${purchase.supplier}` : ""}
                </span>
                <span className="purchase-recent__actions">
                  {purchase.invoicePhotoUrl && (
                    <a href={purchase.invoicePhotoUrl} target="_blank" rel="noreferrer">
                      {t("purchase.viewInvoice")}
                    </a>
                  )}
                  <button
                    type="button"
                    className="link-button"
                    disabled={removingId === purchase.id}
                    onClick={() => void removePurchase(purchase)}
                  >
                    {t("purchase.undo")}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

    </form>
  );
}
