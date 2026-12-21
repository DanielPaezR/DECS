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

interface AddPurchasePanelProps {
  onDone: () => void;
  onCancel: () => void;
}

/** "Agregar compra": se compro mas de algo que ya existe. Se elige el item,
 * la cantidad, el precio y la foto de la factura; suma al Deposito sin crear
 * un item repetido. */
export function AddPurchasePanel({ onDone, onCancel }: AddPurchasePanelProps) {
  const { t } = useTranslation(["stock", "common"]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [choice, setChoice] = useState<MaterialChoice | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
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

  const selected = items.find((item) => item.id === choice?.itemId) ?? null;

  function chooseItem(next: MaterialChoice | null) {
    setChoice(next);
    const item = items.find((candidate) => candidate.id === next?.itemId);
    // El precio de la ultima compra como punto de partida.
    setUnitPrice(item?.price ? String(Number(item.price)) : "");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) {
      setError(t("purchase.chooseItem"));
      return;
    }
    setError(null);
    setSavedMessage(null);
    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("quantity", quantity);
      formData.append("unitPrice", unitPrice);
      if (supplier.trim()) {
        formData.append("supplier", supplier.trim());
      }
      if (note.trim()) {
        formData.append("note", note.trim());
      }
      if (invoice) {
        formData.append("invoice", invoice);
      }
      const response = await apiClient.post<{ item: InventoryItem }>(`/inventory/${selected.id}/purchases`, formData);
      setSavedMessage(
        t("purchase.saved", {
          quantity,
          unit: selected.unit,
          name: selected.name,
          total: response.data.item.stockQuantity,
        }),
      );
      setItems((previous) => previous.map((item) => (item.id === selected.id ? response.data.item : item)));
      setChoice(null);
      setQuantity("1");
      setUnitPrice("");
      setNote("");
      setInvoice(null);
      loadRecent();
      onDone();
    } catch (err) {
      setError(translateApiError(t, err));
    } finally {
      setIsSubmitting(false);
    }
  }

  const total = Number(quantity) > 0 && unitPrice !== "" ? Number(quantity) * Number(unitPrice) : null;

  return (
    <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{t("purchase.title")}</h2>
      <p className="form-hint">{t("purchase.intro")}</p>

      <label>
        {t("purchase.itemLabel")}
        <MaterialPicker
          items={items}
          choice={choice}
          onChoose={chooseItem}
          placeholder={t("purchase.searchPlaceholder")}
          allowFreeText={false}
        />
      </label>
      {selected && (
        <p className="form-hint">{t("purchase.currentStock", { count: selected.stockQuantity, unit: selected.unit })}</p>
      )}

      <div className="purchase-row">
        <label>
          {t("purchase.quantityLabel")}
          <input
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            required
          />
        </label>
        <label>
          {t("purchase.unitPriceLabel")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={unitPrice}
            onChange={(event) => setUnitPrice(event.target.value)}
          />
        </label>
      </div>
      {total !== null && <p className="form-hint">{t("purchase.total", { total: total.toFixed(2) })}</p>}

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

      <div className="form-actions">
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t("purchase.saving") : t("purchase.submit")}
        </button>
        <button type="button" onClick={onCancel}>
          {t("actions.close", { ns: "common" })}
        </button>
      </div>
    </form>
  );
}
