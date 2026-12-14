import type { Activity, ActivityPause } from "../types/activity";

/** Hora (Aruba) de un instante, ej. "4:30 p. m.". */
export function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    timeZone: "America/Aruba",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Minutos en pausa hasta "end" (una pausa abierta cuenta hasta "end"). */
export function pausedMinutes(pauses: ActivityPause[] | undefined, end: string): number {
  const endMs = new Date(end).getTime();
  let total = 0;
  for (const pause of pauses ?? []) {
    const until = Math.min(pause.resumedAt ? new Date(pause.resumedAt).getTime() : endMs, endMs);
    total += Math.max(0, until - new Date(pause.pausedAt).getTime());
  }
  return Math.round(total / 60000);
}

/** Minutos trabajados: de Iniciar a Terminar menos las pausas, o null si falta alguno. */
export function workedMinutes(
  startedAt: string | null,
  completedAt: string | null,
  pauses?: ActivityPause[],
): number | null {
  if (!startedAt || !completedAt) {
    return null;
  }
  const gross = Math.max(0, Math.round((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 60000));
  return Math.max(0, gross - pausedMinutes(pauses, completedAt));
}

/**
 * Aplica en la lista local una actividad actualizada. Si el usuario la acaba
 * de iniciar, sus otras actividades en progreso quedan pausadas (igual que
 * hace el servidor), para que la pantalla no muestre dos en progreso.
 */
export function applyActivityUpdate(list: Activity[], updated: Activity, userId: string | undefined): Activity[] {
  const previous = list.find((activity) => activity.id === updated.id);
  const justStarted = updated.status === "EN_PROGRESO" && previous?.status !== "EN_PROGRESO";
  const now = new Date().toISOString();
  return list.map((activity) => {
    if (activity.id === updated.id) {
      return { ...activity, ...updated };
    }
    if (
      justStarted &&
      userId &&
      activity.status === "EN_PROGRESO" &&
      updated.assignments.some((assignment) => assignment.userId === userId) &&
      activity.assignments.some((assignment) => assignment.userId === userId)
    ) {
      return {
        ...activity,
        status: "PAUSADA",
        pauses: [
          ...(activity.pauses ?? []),
          { id: `local-${activity.id}`, pausedAt: now, resumedAt: null, reason: "OTRA_ACTIVIDAD", automatic: true },
        ],
      };
    }
    return activity;
  });
}
