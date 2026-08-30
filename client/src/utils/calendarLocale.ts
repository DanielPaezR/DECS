/**
 * Indices de dia/mes (0-6 / 0-11) segun Date.getDay()/getMonth() — mismo
 * espiritu que timeAgo.ts: nunca usar Intl/toLocaleDateString para nombres
 * de dia o mes, porque toma el idioma del navegador/sistema, no el elegido
 * dentro de la app, y Papiamento ni siquiera es un locale real reconocido
 * por Intl (cae a otro idioma en silencio). El llamador traduce el indice
 * con i18next (ver client/src/i18n/calendarLabels.ts).
 */
export function getWeekdayIndex(date: Date): number {
  return date.getDay();
}

export function getMonthIndex(date: Date): number {
  return date.getMonth();
}
