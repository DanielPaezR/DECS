/** Pausa de una actividad tal como la devuelve Prisma (solo lo que hace falta). */
export interface PauseSpan {
  pausedAt: Date;
  resumedAt: Date | null;
}

/** Minutos en pausa hasta "end" (una pausa abierta cuenta hasta "end"). */
export function pausedMinutes(pauses: PauseSpan[], end: Date): number {
  let total = 0;
  for (const pause of pauses) {
    const until = pause.resumedAt ?? end;
    const ms = Math.min(until.getTime(), end.getTime()) - pause.pausedAt.getTime();
    if (ms > 0) {
      total += ms;
    }
  }
  return Math.round(total / 60000);
}

/** Minutos trabajados: de Iniciar a Terminar, menos el tiempo en pausa. */
export function workedMinutes(startedAt: Date | null, completedAt: Date | null, pauses: PauseSpan[]): number | null {
  if (!startedAt || !completedAt) {
    return null;
  }
  const gross = Math.max(0, Math.round((completedAt.getTime() - startedAt.getTime()) / 60000));
  return Math.max(0, gross - pausedMinutes(pauses, completedAt));
}
