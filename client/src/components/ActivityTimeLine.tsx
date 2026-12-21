import { isFinishedActivityStatus } from "../types/activity";
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { Activity, ActivityPause } from "../types/activity";
import { formatClockTime, pausedMinutes, workedMinutes, workerTimer } from "../utils/activityTimer";
import { formatHoursFromMinutes } from "../utils/formatHours";
import { shortPersonName } from "../utils/personName";

interface Timer {
  startedAt: string | null;
  endedAt: string | null;
  pauses: ActivityPause[];
}

/** "Desde 4:00 p. m. hasta 4:30 p. m. · Total 30m", "Pausada desde ..." o "Iniciada a las ...". */
function timerText(t: TFunction, timer: Timer, done: boolean, now?: number): string | null {
  const { startedAt, endedAt, pauses } = timer;
  const openPause = pauses.find((pause) => !pause.resumedAt);
  if (done && endedAt) {
    const minutes = workedMinutes(startedAt, endedAt, pauses);
    const paused = pausedMinutes(pauses, endedAt);
    return startedAt && minutes !== null
      ? t(paused > 0 ? "timer.rangeWithPauses" : "timer.range", {
          from: formatClockTime(startedAt),
          to: formatClockTime(endedAt),
          paused: formatHoursFromMinutes(paused),
          total: formatHoursFromMinutes(minutes),
        })
      : t("timer.finishedAt", { time: formatClockTime(endedAt) });
  }
  if (!done && openPause) {
    return t("timer.pausedAt", { time: formatClockTime(openPause.pausedAt), reason: t(`pauseReason.${openPause.reason}`) });
  }
  if (!done && startedAt) {
    // Solo en la tarjeta del propio tecnico: cuanto lleva trabajado (sin pausas).
    const sofar = now ? workedMinutes(startedAt, new Date(now).toISOString(), pauses) : null;
    return sofar !== null
      ? t("timer.running", { time: formatClockTime(startedAt), total: formatHoursFromMinutes(sofar) })
      : t("timer.startedAt", { time: formatClockTime(startedAt) });
  }
  return null;
}

/**
 * Horas de la actividad. Cada tecnico lleva su propio tiempo: con userId se
 * muestra solo el de ese tecnico (su tarjeta); sin el, una linea por
 * tecnico que la inicio (vista de gestion). Nada si no hay horas.
 */
export function ActivityTimeLine({
  activity,
  userId,
}: {
  activity: Pick<Activity, "status" | "startedAt" | "completedAt" | "pauses" | "assignments">;
  userId?: string;
}) {
  const { t } = useTranslation("activities");
  const mineRunning = !!userId && workerTimer(activity, userId)?.state === "running";
  const [now, setNow] = useState(() => Date.now());
  // Mientras su tiempo corre, se actualiza cada minuto.
  useEffect(() => {
    if (!mineRunning) {
      return;
    }
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [mineRunning]);
  const done = isFinishedActivityStatus(activity.status);
  const active = done || activity.status === "EN_PROGRESO" || activity.status === "PAUSADA";
  if (!active) {
    return null;
  }

  const mine = userId ? workerTimer(activity, userId) : null;
  let lines: { key: string; name?: string; text: string | null }[];
  if (mine) {
    lines = [{ key: "me", text: timerText(t, mine, done, mineRunning ? now : undefined) }];
  } else if (activity.assignments.some((assignment) => assignment.startedAt)) {
    lines = activity.assignments
      .filter((assignment) => assignment.startedAt)
      .map((assignment) => ({
        key: assignment.userId,
        name: shortPersonName(assignment.user.name),
        text: timerText(t, workerTimer(activity, assignment.userId)!, done),
      }));
  } else {
    // Actividades sin tiempo por tecnico (iniciadas antes de este cambio).
    lines = [
      {
        key: "activity",
        text: timerText(t, { startedAt: activity.startedAt, endedAt: activity.completedAt, pauses: activity.pauses ?? [] }, done),
      },
    ];
  }

  const visible = lines.filter((line) => line.text);
  if (visible.length === 0) {
    return null;
  }
  return (
    <div className="activity-time-lines">
      {visible.map((line) => (
        <span key={line.key} className="card-meta activity-time-line">
          <Clock size={14} aria-hidden="true" />
          <span>
            {line.name && <strong>{line.name}: </strong>}
            {line.text}
          </span>
        </span>
      ))}
    </div>
  );
}
