/** Filtro de historiales (buscador + mes + dia), ver HistoryFilters. */
export interface HistoryFilterValue {
  search: string;
  /** YYYY-MM o "" */
  month: string;
  /** YYYY-MM-DD o "" */
  day: string;
}

export const EMPTY_HISTORY_FILTER: HistoryFilterValue = { search: "", month: "", day: "" };

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Dia (YYYY-MM-DD) en hora de Aruba de un instante; una fecha sin hora
 * ("2026-11-20" o "...T00:00:00.000Z" de un campo solo-fecha) se toma tal cual. */
export function arubaDayKey(iso: string, dateOnly = false): string {
  if (dateOnly) {
    return iso.slice(0, 10);
  }
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Aruba" });
}

/** true si el registro pasa el filtro: su dia cae en el mes/dia elegido y
 * alguno de sus textos contiene lo buscado (sin acentos ni mayusculas). */
export function matchesHistory(filter: HistoryFilterValue, dayKey: string, texts: (string | null | undefined)[]): boolean {
  if (filter.day && dayKey !== filter.day) {
    return false;
  }
  if (!filter.day && filter.month && !dayKey.startsWith(filter.month)) {
    return false;
  }
  const needle = normalize(filter.search.trim());
  return !needle || texts.some((text) => text && normalize(text).includes(needle));
}
