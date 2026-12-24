import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { InventoryItem } from "../types/inventory";
import { thumbnailUrl } from "../utils/cloudinaryUrl";

function SearchIcon() {
  return (
    <svg className="material-picker__icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <line x1="15" y1="15" x2="21" y2="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export interface MaterialChoice {
  /** null = no esta en el catalogo (texto libre). */
  itemId: string | null;
  name: string;
  unit: string;
  photoUrl?: string | null;
}

/** Miniatura del material (o un recuadro con una caja si no tiene foto). */
function MaterialThumb({ photoUrl, emptyIcon = "📦" }: { photoUrl?: string | null; emptyIcon?: string }) {
  return photoUrl ? (
    <img src={thumbnailUrl(photoUrl)} alt="" className="material-picker__thumb" loading="lazy" />
  ) : (
    <span className="material-picker__thumb material-picker__thumb--empty" aria-hidden="true">
      {emptyIcon}
    </span>
  );
}

export type PickerItem = Pick<InventoryItem, "id" | "name" | "unit" | "photoUrl">;

interface MaterialPickerProps {
  items: PickerItem[];
  choice: MaterialChoice | null;
  onChoose: (choice: MaterialChoice | null) => void;
  /** Texto de la lupa cuando todavia no hay nada escrito. */
  placeholder: string;
  /** false = solo materiales del catalogo (ej. entregas del Deposito). */
  allowFreeText?: boolean;
  /** Icono cuando el item no tiene foto. */
  emptyIcon?: string;
}

// Lista desplegable con scroll: al tocar la lupa sale todo (ordenado) y al
// escribir se filtra.
const MAX_RESULTS = 300;

/** Buscador de materiales con lupa: escribes y filtra el catalogo (la lista va
 * a ser larga). Si lo escrito no esta en el catalogo, ofrece usarlo tal cual
 * como texto libre. */
export function MaterialPicker({
  items,
  choice,
  onChoose,
  placeholder,
  allowFreeText = true,
  emptyIcon,
}: MaterialPickerProps) {
  const { t } = useTranslation("requestMaterials");
  const listId = useId();
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  const needle = query.trim().toLowerCase();
  const matches = (needle ? items.filter((item) => item.name.toLowerCase().includes(needle)) : [...items])
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_RESULTS);
  const hasExactMatch = items.some((item) => item.name.toLowerCase() === needle);

  function choose(next: MaterialChoice) {
    onChoose(next);
    setQuery("");
    setIsOpen(false);
  }

  if (choice) {
    return (
      <div className="material-picker material-picker--chosen">
        {choice.itemId && <MaterialThumb photoUrl={choice.photoUrl} />}
        <span className="material-picker__chosen-name">{choice.name}</span>
        <SearchIcon />
        <button type="button" className="material-picker__clear" onClick={() => onChoose(null)} aria-label={t("clearMaterial")}>
          ✕
        </button>
      </div>
    );
  }

  return (
    <div className="material-picker">
      <input
        type="search"
        value={query}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-controls={listId}
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onClick={() => setIsOpen(true)}
        onBlur={() => window.setTimeout(() => setIsOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") {
            return;
          }
          event.preventDefault();
          if (matches[0]) {
            choose({ itemId: matches[0].id, name: matches[0].name, unit: matches[0].unit, photoUrl: matches[0].photoUrl });
          } else if (needle && allowFreeText) {
            choose({ itemId: null, name: query.trim(), unit: "" });
          }
        }}
      />
      <SearchIcon />
      {isOpen && (matches.length > 0 || (needle && allowFreeText)) && (
        <ul id={listId} className="material-picker__results" role="listbox">
          {matches.map((item) => (
            <li key={item.id} role="option" aria-selected={false}>
              <button
                type="button"
                className="material-picker__option"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose({ itemId: item.id, name: item.name, unit: item.unit, photoUrl: item.photoUrl })}
              >
                <MaterialThumb photoUrl={item.photoUrl} emptyIcon={emptyIcon} />
                <span>
                  {item.name} {item.unit && <span className="material-picker__unit">({item.unit})</span>}
                </span>
              </button>
            </li>
          ))}
          {allowFreeText && needle && !hasExactMatch && (
            <li role="option" aria-selected={false}>
              <button
                type="button"
                className="material-picker__free"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose({ itemId: null, name: query.trim(), unit: "" })}
              >
                {t("useFreeText", { name: query.trim() })}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
