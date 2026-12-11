/** Hora (Aruba) de un instante, ej. "4:30 p. m.". */
export function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    timeZone: "America/Aruba",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Minutos entre Iniciar y Terminar, o null si falta alguno. */
export function workedMinutes(startedAt: string | null, completedAt: string | null): number | null {
  if (!startedAt || !completedAt) {
    return null;
  }
  return Math.max(0, Math.round((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 60000));
}
