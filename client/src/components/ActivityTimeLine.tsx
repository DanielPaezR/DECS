import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Activity } from "../types/activity";
import { formatClockTime, workedMinutes } from "../utils/activityTimer";
import { formatHoursFromMinutes } from "../utils/formatHours";

/** "Desde 4:00 p. m. hasta 4:30 p. m. · Total 30m" (o "Iniciada a las ..."
 * mientras esta en progreso). Nada si la actividad no tiene horas. */
export function ActivityTimeLine({ activity }: { activity: Pick<Activity, "status" | "startedAt" | "completedAt"> }) {
  const { t } = useTranslation("activities");
  const { status, startedAt, completedAt } = activity;

  let text: string | null = null;
  if (status === "COMPLETADA" && completedAt) {
    const minutes = workedMinutes(startedAt, completedAt);
    text =
      startedAt && minutes !== null
        ? t("timer.range", {
            from: formatClockTime(startedAt),
            to: formatClockTime(completedAt),
            total: formatHoursFromMinutes(minutes),
          })
        : t("timer.finishedAt", { time: formatClockTime(completedAt) });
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
