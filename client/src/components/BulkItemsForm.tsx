import { useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Camera, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { translateStatus } from "../i18n/statusLabel";
import { INVENTORY_ITEM_TYPES } from "../types/inventory";
import type { InventoryFolder, InventoryItemType } from "../types/inventory";

interface BulkRow {
  key: string;
  name: string;
  unit: string;
  quantity: string;
  price: string;
  photo: File | null;
  photoPreview: string | null;
}

function emptyRow(unit = "unidad"): BulkRow {
  return { key: crypto.randomUUID(), name: "", unit, quantity: "", price: "", photo: null, photoPreview: null };
}

interface BulkItemsFormProps {
  folders: InventoryFolder[];
  defaultFolderId: string;
  onSaved: () => Promise<void> | void;
  onClose: () => void;
}

/** Cargar varios items nuevos de una vez (una fila por item) en vez de uno por
 * uno con "Nuevo item". Cada fila se crea con el mismo endpoint de siempre;
 * si una falla, las que ya se guardaron se quitan de la lista y el resto queda
 * para corregir y reintentar. */
export function BulkItemsForm({ folders, defaultFolderId, onSaved, onClose }: BulkItemsFormProps) {
  const { t } = useTranslation(["inventory", "common"]);
  const [folderId, setFolderId] = useState(defaultFolderId);
  const [type, setType] = useState<InventoryItemType>("MATERIAL");
  const [rows, setRows] = useState<BulkRow[]>(() => [emptyRow(), emptyRow(), emptyRow()]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const lastNameRef = useRef<HTMLInputElement>(null);

  function updateRow(key: string, patch: Partial<BulkRow>) {
    setRows((previous) => previous.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function addRow() {
    // La unidad de la ultima fila se repite: casi siempre se cargan varios de lo mismo.
    setRows((previous) => [...previous, emptyRow(previous[previous.length - 1]?.unit || "unidad")]);
    setTimeout(() => lastNameRef.current?.focus(), 0);
  }

  function removeRow(key: string) {
    setRows((previous) => (previous.length > 1 ? previous.filter((row) => row.key !== key) : previous));
  }

  function handlePhoto(key: string, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    updateRow(key, { photo: file, photoPreview: file ? URL.createObjectURL(file) : null });
  }

  const filledRows = rows.filter((row) => row.name.trim());

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSavedCount(0);
    if (filledRows.length === 0) {
      setError(t("bulkNeedOne", { ns: "inventory" }));
      return;
    }
    setIsSubmitting(true);
    let saved = 0;
    const savedKeys = new Set<string>();
    try {
      for (const row of filledRows) {
        const formData = new FormData();
        formData.append("name", row.name.trim());
        formData.append("type", type);
        formData.append("unit", row.unit.trim() || "unidad");
        formData.append("stockQuantity", row.quantity || "0");
        formData.append("lowStockThreshold", "");
        formData.append("price", row.price);
        if (folderId) {
          formData.append("folderId", folderId);
        }
        if (row.photo) {
          formData.append("photo", row.photo);
        }
        try {
          await apiClient.post("/inventory", formData);
        } catch (rowError) {
          setError(`${row.name}: ${translateApiError(t, rowError)}`);
          throw rowError;
        }
        saved += 1;
        savedKeys.add(row.key);
      }
    } catch {
      // El error de la fila ya se mostro arriba.
    } finally {
      setSavedCount(saved);
      if (saved > 0) {
        setRows((previous) => {
          const remaining = previous.filter((row) => !savedKeys.has(row.key) && row.name.trim());
          return remaining.length > 0 ? remaining : [emptyRow(), emptyRow(), emptyRow()];
        });
        await onSaved();
      }
      setIsSubmitting(false);
    }
  }

  return (
    <form className="inline-form bulk-items-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{t("bulkTitle", { ns: "inventory" })}</h2>
      <p className="form-hint">{t("bulkHint", { ns: "inventory" })}</p>

      <div className="bulk-items-form__top">
        <label>
          {t("folderLabel", { ns: "inventory" })}
          <select value={folderId} onChange={(event) => setFolderId(event.target.value)}>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("typeLabel", { ns: "inventory" })}
          <select value={type} onChange={(event) => setType(event.target.value as InventoryItemType)}>
            {INVENTORY_ITEM_TYPES.map((value) => (
              <option key={value} value={value}>
                {translateStatus(t, "inventory", "itemType", value)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ol className="bulk-items-form__rows">
        {rows.map((row, index) => (
          <li key={row.key} className="bulk-row">
            <span className="bulk-row__number">{index + 1}</span>
            <label className="bulk-row__photo" title={t("photoLabel", { ns: "inventory" })}>
              {row.photoPreview ? <img src={row.photoPreview} alt="" /> : <Camera size={18} aria-hidden="true" />}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => handlePhoto(row.key, event)} />
            </label>
            <input
              ref={index === rows.length - 1 ? lastNameRef : undefined}
              className="bulk-row__name"
              value={row.name}
              onChange={(event) => updateRow(row.key, { name: event.target.value })}
              placeholder={t("nameLabel", { ns: "inventory" })}
              aria-label={t("nameLabel", { ns: "inventory" })}
            />
            <input
              className="bulk-row__qty"
              type="number"
              min="0"
              step="1"
              inputMode="numeric"
              value={row.quantity}
              onChange={(event) => updateRow(row.key, { quantity: event.target.value })}
              placeholder="0"
              aria-label={t("stockQuantityLabel", { ns: "inventory" })}
            />
            <input
              className="bulk-row__unit"
              value={row.unit}
              onChange={(event) => updateRow(row.key, { unit: event.target.value })}
              placeholder={t("unitPlaceholder", { ns: "inventory" })}
              aria-label={t("unitLabel", { ns: "inventory" })}
            />
            <input
              className="bulk-row__price"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={row.price}
              onChange={(event) => updateRow(row.key, { price: event.target.value })}
              placeholder={t("bulkPrice", { ns: "inventory" })}
              aria-label={t("priceLabel", { ns: "inventory" })}
            />
            <button
              type="button"
              className="bulk-row__remove"
              onClick={() => removeRow(row.key)}
              aria-label={t("bulkRemoveRow", { ns: "inventory" })}
              disabled={rows.length === 1}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>

      <button type="button" className="bulk-items-form__add" onClick={addRow}>
        <Plus size={16} aria-hidden="true" />
        {t("bulkAddRow", { ns: "inventory" })}
      </button>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {savedCount > 0 && <p className="card-description">{t("bulkSaved", { ns: "inventory", count: savedCount })}</p>}

      <div className="form-actions">
        <button type="submit" disabled={isSubmitting || filledRows.length === 0}>
          {isSubmitting ? t("saving", { ns: "inventory" }) : t("bulkSubmit", { ns: "inventory", count: filledRows.length })}
        </button>
        <button type="button" onClick={onClose}>
          {t("actions.close", { ns: "common" })}
        </button>
      </div>
    </form>
  );
}
