/** Pausa de un cronometro tal como la devuelve Prisma (solo lo que hace falta). */
export interface PauseSpan {
  pausedAt: Date;
  resumedAt: Date | null;
}

/** Tramos [inicio, fin] en ms. */
export type Interval = [number, number];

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

/** Tramos realmente trabajados: de startedAt a end, quitando las pausas. */
export function workIntervals(startedAt: Date, end: Date, pauses: PauseSpan[]): Interval[] {
  let segments: Interval[] = [[startedAt.getTime(), end.getTime()]];
  for (const pause of pauses) {
    const from = pause.pausedAt.getTime();
    const to = (pause.resumedAt ?? end).getTime();
    const next: Interval[] = [];
    for (const [a, b] of segments) {
      if (to <= a || from >= b) {
        next.push([a, b]);
        continue;
      }
      if (from > a) {
        next.push([a, from]);
      }
      if (to < b) {
        next.push([to, b]);
      }
    }
    segments = next;
  }
  return segments.filter(([a, b]) => b > a);
}

/** Minutos de una lista de tramos, contando una sola vez lo que se superpone. */
export function unionMinutes(intervals: Interval[]): number {
  const sorted = [...intervals].sort((x, y) => x[0] - y[0]);
  let total = 0;
  let current: Interval | null = null;
  for (const [a, b] of sorted) {
    if (!current || a > current[1]) {
      if (current) {
        total += current[1] - current[0];
      }
      current = [a, b];
    } else {
      current[1] = Math.max(current[1], b);
    }
  }
  if (current) {
    total += current[1] - current[0];
  }
  return Math.round(total / 60000);
}

/** Minutos trabajados: de Iniciar a Terminar, menos el tiempo en pausa. */
export function workedMinutes(startedAt: Date | null, completedAt: Date | null, pauses: PauseSpan[]): number | null {
  if (!startedAt || !completedAt) {
    return null;
  }
  return unionMinutes(workIntervals(startedAt, completedAt, pauses));
}
