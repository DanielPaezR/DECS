/** UserDaySummary.totalMinutes -> "1.50h", etc. Unica fuente para no repetir
 * el mismo (totalMinutes / 60).toFixed(2) en cada pantalla que muestra horas. */
// Dos decimales: 23 min = 0.38h (con uno solo se veia 0.4h y no se sabia cuantos minutos eran).
export function formatHoursFromMinutes(totalMinutes: number): string {
  return `${(totalMinutes / 60).toFixed(2)}h`;
}
