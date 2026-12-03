import { useState } from "react";
import type { InventoryItem } from "../types/inventory";
import type { StockRow } from "../types/stock";
import type { MaterialChoice } from "./MaterialPicker";

export interface MaterialLine extends MaterialChoice {
  key: number;
  quantity: string;
}

let nextKey = 1;

export function newLineKey(): number {
  return nextKey++;
}

/** Estado de la lista de materiales (lineas ya agregadas + la que se esta
 * eligiendo). Es el mismo en todos los formularios que mueven material. */
export function useMaterialLines() {
  const [lines, setLines] = useState<MaterialLine[]>([]);
  const [draft, setDraft] = useState<MaterialChoice | null>(null);
  const [draftQuantity, setDraftQuantity] = useState("1");

  /** Lo que se va a enviar: las lineas y, si quedo algo elegido sin "+", tambien eso. */
  function collect(): MaterialLine[] {
    const all = [...lines];
    if (draft) {
      all.push({ ...draft, key: nextKey++, quantity: draftQuantity || "1" });
    }
    return all;
  }

  function reset() {
    setLines([]);
    setDraft(null);
    setDraftQuantity("1");
  }

  /** Saca de la lista lo que ya se guardo (si algo fallo a la mitad). */
  function removeDone(doneItemIds: Set<string>) {
    setLines((previous) => previous.filter((line) => !line.itemId || !doneItemIds.has(line.itemId)));
    if (draft?.itemId && doneItemIds.has(draft.itemId)) {
      setDraft(null);
      setDraftQuantity("1");
    }
  }

  return { lines, setLines, draft, setDraft, draftQuantity, setDraftQuantity, collect, collectCount: () => lines.length + (draft ? 1 : 0), reset, removeDone, isEmpty: lines.length === 0 && !draft };
}

export type MaterialLinesState = ReturnType<typeof useMaterialLines>;

/** Stock (del tecnico o de la Ban) en el formato del buscador del catalogo. */
export function stockRowsAsItems(rows: StockRow[]): InventoryItem[] {
  return rows
    .filter((row) => row.quantity > 0)
    .map((row) => ({
      id: row.itemId,
      name: row.item.name,
      type: "MATERIAL",
      unit: row.item.unit,
      stockQuantity: row.quantity,
      lowStockThreshold: null,
      notes: null,
      photoUrl: row.item.photoUrl,
      photoPublicId: null,
      folderId: null,
      createdAt: "",
      updatedAt: "",
    }));
}
