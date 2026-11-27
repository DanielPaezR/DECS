/** Minutos -> "7h 50m" (igual que la app anterior), "45m" o "8h". Unica fuente
 * para todas las pantallas que muestran horas. */
export function formatHoursFromMinutes(totalMinutes: number): string {
  const rounded = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  if (hours === 0) {
    return `${minutes}m`;
  }
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/** Horas en decimal (lo que mandan el panel y los reportes, ej. 7.83) -> "7h 50m". */
export function formatHoursFromDecimal(hours: number): string {
  return formatHoursFromMinutes(hours * 60);
}
