import { useTranslation } from "react-i18next";
import type { InventoryItem } from "../types/inventory";
import { MaterialPicker } from "./MaterialPicker";
import { newLineKey } from "./materialLines";
import type { MaterialLinesState } from "./materialLines";
import { thumbnailUrl } from "../utils/cloudinaryUrl";

interface MaterialLinesEditorProps {
  state: MaterialLinesState;
  /** Materiales que se pueden elegir; su stockQuantity es el maximo disponible. */
  items: InventoryItem[];
  placeholder: string;
}

/** Lista de materiales con buscador (foto + nombre), cantidad, "+" para
 * agregar otro y ✕ para quitar. Se usa en la entrega del Deposito, en el
 * material usado de una actividad y en Mi vehiculo → Enviar. */
export function MaterialLinesEditor({ state, items, placeholder }: MaterialLinesEditorProps) {
  const { t } = useTranslation(["stock"]);
  const { lines, setLines, draft, setDraft, draftQuantity, setDraftQuantity } = state;

  function availableOf(itemId: string | null): number | null {
    return items.find((item) => item.id === itemId)?.stockQuantity ?? null;
  }

  function addDraft() {
    if (!draft) {
      return;
    }
    setLines((previous) => [...previous, { ...draft, key: newLineKey(), quantity: draftQuantity || "1" }]);
    setDraft(null);
    setDraftQuantity("1");
  }

  const draftAvailable = availableOf(draft?.itemId ?? null);

  return (
    <>
      <ul className="material-rows">
        {lines.map((line) => (
          <li key={line.key} className="material-row">
            <span className="material-row__name">
              {line.photoUrl ? <img src={thumbnailUrl(line.photoUrl)} alt="" className="material-picker__thumb" loading="lazy" /> : null}
              <span>{line.name}</span>
            </span>
            <input
              type="number"
              min="1"
              max={availableOf(line.itemId) ?? undefined}
              step="1"
              className="material-row__qty"
              value={line.quantity}
              onChange={(event) =>
                setLines((previous) =>
                  previous.map((other) => (other.key === line.key ? { ...other, quantity: event.target.value } : other)),
                )
              }
              aria-label={t("quantityLabel", { ns: "stock" })}
              required
            />
            <span className="material-row__unit">{line.unit}</span>
            <button
              type="button"
              className="material-row__remove"
              onClick={() => setLines((previous) => previous.filter((other) => other.key !== line.key))}
              aria-label={t("removeMaterial", { ns: "stock" })}
            >
              ✕
            </button>
          </li>
        ))}
        <li className="material-row material-row--draft">
          <MaterialPicker
            items={items.filter((item) => !lines.some((line) => line.itemId === item.id))}
            choice={draft}
            onChoose={setDraft}
            placeholder={placeholder}
            allowFreeText={false}
          />
          <input
            type="number"
            min="1"
            max={draftAvailable ?? undefined}
            step="1"
            className="material-row__qty"
            value={draftQuantity}
            onChange={(event) => setDraftQuantity(event.target.value)}
            aria-label={t("quantityLabel", { ns: "stock" })}
            disabled={!draft}
          />
          <span className="material-row__unit">{draft?.unit}</span>
          <button
            type="button"
            className="material-row__add"
            onClick={addDraft}
            disabled={!draft}
            aria-label={t("addMaterial", { ns: "stock" })}
          >
            +
          </button>
        </li>
      </ul>
      {draft && draftAvailable !== null && <p className="form-hint">{t("available", { ns: "stock", count: draftAvailable })}</p>}
    </>
  );
}
