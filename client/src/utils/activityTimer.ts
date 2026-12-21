import type { Activity, ActivityPause, ActivityPauseReason, ActivityStatus } from "../types/activity";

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
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
  pauses?: ActivityPause[],
): number | null {
  if (!startedAt || !completedAt) {
    return null;
  }
  const gross = Math.max(0, Math.round((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 60000));
  return Math.max(0, gross - pausedMinutes(pauses, completedAt));
}

export type WorkerTimerState = "idle" | "running" | "paused" | "done";

export interface WorkerTimer {
  state: WorkerTimerState;
  startedAt: string | null;
  endedAt: string | null;
  pauses: ActivityPause[];
  openPause: ActivityPause | null;
}

/** El cronometro propio de un tecnico en la actividad (cada uno lleva el suyo). */
export function workerTimer(activity: Pick<Activity, "assignments" | "pauses">, userId: string): WorkerTimer | null {
  const assignment = activity.assignments.find((item) => item.userId === userId);
  if (!assignment) {
    return null;
  }
  const pauses = (activity.pauses ?? []).filter((pause) => pause.userId === userId);
  const openPause = pauses.find((pause) => !pause.resumedAt) ?? null;
  const startedAt = assignment.startedAt ?? null;
  const endedAt = assignment.endedAt ?? null;
  const state: WorkerTimerState = !startedAt ? "idle" : endedAt ? "done" : openPause ? "paused" : "running";
  return { state, startedAt, endedAt, pauses, openPause };
}

/** Estado de la actividad segun los tiempos (igual que el servidor). */
function statusFromTimers(activity: Activity): ActivityStatus {
  if (activity.status !== "EN_PROGRESO" && activity.status !== "PAUSADA") {
    return activity.status;
  }
  const timers = activity.assignments.map((assignment) => workerTimer(activity, assignment.userId));
  if (!timers.some((timer) => timer && (timer.state === "running" || timer.state === "paused"))) {
    return activity.status;
  }
  return timers.some((timer) => timer?.state === "running") ? "EN_PROGRESO" : "PAUSADA";
}

function pauseFor(activity: Activity, userId: string, at: string, reason: ActivityPauseReason, automatic: boolean): Activity {
  const timer = workerTimer(activity, userId);
  if (timer?.state !== "running") {
    return activity;
  }
  const paused: Activity = {
    ...activity,
    pauses: [
      ...(activity.pauses ?? []),
      { id: `local-${activity.id}-${at}`, userId, pausedAt: at, resumedAt: null, reason, automatic },
    ],
  };
  return { ...paused, status: statusFromTimers(paused) };
}

/**
 * Lo que hace el servidor con el tiempo del tecnico al tocar un boton, para
 * mostrarlo ya cuando no hay senal (se confirma al enviarse).
 */
export function applyLocalStatus(
  activity: Activity,
  userId: string,
  target: ActivityStatus,
  at: string,
  reason: ActivityPauseReason = "OTRO",
): Activity {
  if (target === "EN_PROGRESO") {
    return {
      ...activity,
      status: "EN_PROGRESO",
      startedAt: activity.startedAt ?? at,
      completedAt: null,
      assignments: activity.assignments.map((assignment) =>
        assignment.userId === userId ? { ...assignment, startedAt: assignment.startedAt ?? at, endedAt: null } : assignment,
      ),
      pauses: (activity.pauses ?? []).map((pause) =>
        pause.userId === userId && !pause.resumedAt ? { ...pause, resumedAt: at } : pause,
      ),
    };
  }
  if (target === "PAUSADA") {
    return pauseFor(activity, userId, at, reason, false);
  }
  if (target === "COMPLETADA" || target === "EN_REVISION") {
    // Terminar: queda "por revisar" (el servidor dice el estado final).
    return {
      ...activity,
      status: "EN_REVISION",
      completedAt: at,
      assignments: activity.assignments.map((assignment) =>
        assignment.startedAt && !assignment.endedAt ? { ...assignment, endedAt: at } : assignment,
      ),
      pauses: (activity.pauses ?? []).map((pause) => (pause.resumedAt ? pause : { ...pause, resumedAt: at })),
    };
  }
  return { ...activity, status: target };
}

/**
 * Aplica en la lista local una actividad actualizada. Si el usuario acaba de
 * iniciar su tiempo en ella, su tiempo en las otras queda pausado (igual que
 * hace el servidor); el de sus companeros no se toca.
 */
export function applyActivityUpdate(list: Activity[], updated: Activity, userId: string | undefined): Activity[] {
  const previous = list.find((activity) => activity.id === updated.id);
  const justStarted =
    !!userId &&
    workerTimer(updated, userId)?.state === "running" &&
    (!previous || workerTimer(previous, userId)?.state !== "running");
  const now = new Date().toISOString();
  return list.map((activity) => {
    if (activity.id === updated.id) {
      return { ...activity, ...updated };
    }
    if (justStarted && userId) {
      return pauseFor(activity, userId, now, "OTRA_ACTIVIDAD", true);
    }
    return activity;
  });
}
