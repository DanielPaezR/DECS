import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Activity } from "../types/activity";
import { formatClockTime, pausedMinutes, workedMinutes } from "../utils/activityTimer";
import { formatHoursFromMinutes } from "../utils/formatHours";

/** "Desde 4:00 p. m. hasta 4:30 p. m. · Total 30m" (o "Iniciada a las ..."
 * mientras esta en progreso). Nada si la actividad no tiene horas. */
export function ActivityTimeLine({
  activity,
}: {
  activity: Pick<Activity, "status" | "startedAt" | "completedAt" | "pauses">;
}) {
  const { t } = useTranslation("activities");
  const { status, startedAt, completedAt, pauses } = activity;
  const openPause = (pauses ?? []).find((pause) => !pause.resumedAt);

  let text: string | null = null;
  if (status === "COMPLETADA" && completedAt) {
    const minutes = workedMinutes(startedAt, completedAt, pauses);
    const paused = pausedMinutes(pauses, completedAt);
    text =
      startedAt && minutes !== null
        ? t(paused > 0 ? "timer.rangeWithPauses" : "timer.range", {
            from: formatClockTime(startedAt),
            to: formatClockTime(completedAt),
            paused: formatHoursFromMinutes(paused),
            total: formatHoursFromMinutes(minutes),
          })
        : t("timer.finishedAt", { time: formatClockTime(completedAt) });
  } else if (status === "PAUSADA" && openPause) {
    text = t("timer.pausedAt", {
      time: formatClockTime(openPause.pausedAt),
      reason: t(`pauseReason.${openPause.reason}`),
    });
  } else if (status === "EN_PROGRESO" && startedAt) {
    text = t("timer.startedAt", { time: formatClockTime(startedAt) });
  }

  if (!text) {
    return null;
  }
  return (
    <span className="card-meta activity-time-line">
      <Clock size={14} aria-hidden="true" />
      {text}
    </span>
  );
}
