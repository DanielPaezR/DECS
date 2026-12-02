import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Clock, Coffee, Timer, Zap } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { DaySummary, UserDaySummary } from "../types/timeEntry";
import { formatHoursFromMinutes } from "../utils/formatHours";

const ARUBA_TZ = "America/Aruba";

/** Limites del mes en hora de Aruba (UTC-4 fijo, sin horario de verano). */
function monthRange(year: number, month: number): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const next = month === 11 ? { y: year + 1, m: 0 } : { y: year, m: month + 1 };
  return {
    from: `${year}-${pad(month + 1)}-01T04:00:00.000Z`,
    to: `${next.y}-${pad(next.m + 1)}-01T04:00:00.000Z`,
  };
}

function arubaToday(): { year: number; month: number; key: string } {
  const key = new Date().toLocaleDateString("en-CA", { timeZone: ARUBA_TZ }); // YYYY-MM-DD
  const [year, month] = key.split("-").map(Number);
  return { year, month: month - 1, key };
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: ARUBA_TZ });
}

function dayLabel(dateKey: string): string {
  return new Date(`${dateKey}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", timeZone: "UTC" });
}

/** Lo trabajado del dia, contando en vivo la jornada de hoy si sigue abierta. */
function dayTotal(day: DaySummary): number {
  return day.totalMinutes + (day.liveMinutes ?? 0);
}

function dayOvertime(day: DaySummary): number {
  return day.overtimeMinutes + (day.liveOvertimeMinutes ?? 0);
}

/** "Mis horas" del perfil: el mes de la propia persona (el servidor siempre
 * responde con las horas de quien pregunta, nunca las de otro). */
export function MyMonthHours() {
  const { t } = useTranslation(["profile", "hours", "common"]);
  const today = arubaToday();
  const [year, setYear] = useState(today.year);
  const [month, setMonth] = useState(today.month);
  const [summary, setSummary] = useState<UserDaySummary | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSummary(undefined);
    setError(null);
    apiClient
      .get<{ summary: UserDaySummary[] }>("/time-entries/summary/mine", { params: monthRange(year, month) })
      .then((response) => {
        if (!cancelled) {
          setSummary(response.data.summary[0] ?? null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(translateApiError(t, loadError));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month]);

  function moveMonth(delta: number) {
    const total = year * 12 + month + delta;
    setYear(Math.floor(total / 12));
    setMonth(total % 12);
  }

  const isCurrentMonth = year === today.year && month === today.month;
  const monthName = new Date(Date.UTC(year, month, 15)).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const days = [...(summary?.byDay ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const workedDays = days.filter((day) => dayTotal(day) > 0);
  const total = days.reduce((sum, day) => sum + dayTotal(day), 0);
  const overtime = days.reduce((sum, day) => sum + dayOvertime(day), 0);
  const normal = total - overtime;
  const lunch = days.reduce((sum, day) => sum + day.lunchMinutes, 0);
  const average = workedDays.length > 0 ? total / workedDays.length : 0;
  // Jornadas que quedaron sin SALIDA (no cuentan hasta que se corrijan); la de hoy en curso no.
  const forgotten = days.filter((day) => day.hasOpenEntry && !((day.liveMinutes ?? 0) > 0));

  const stats = [
    { key: "total", icon: Clock, label: t("hours.total", { ns: "profile" }), value: formatHoursFromMinutes(total) },
    { key: "normal", icon: Timer, label: t("hours.normal", { ns: "profile" }), value: formatHoursFromMinutes(normal) },
    { key: "extra", icon: Zap, label: t("hours.extra", { ns: "profile" }), value: formatHoursFromMinutes(overtime), alert: true },
    { key: "lunch", icon: Coffee, label: t("hours.breaks", { ns: "profile" }), value: formatHoursFromMinutes(lunch) },
    { key: "days", icon: CalendarDays, label: t("hours.days", { ns: "profile" }), value: String(workedDays.length) },
    { key: "avg", icon: Clock, label: t("hours.average", { ns: "profile" }), value: formatHoursFromMinutes(average) },
  ];

  return (
    <section className="my-month-hours">
      <h2 className="section-label">{t("hours.title", { ns: "profile" })}</h2>

      <div className="my-month-hours__nav">
        <button type="button" onClick={() => moveMonth(-1)} aria-label={t("hours.prevMonth", { ns: "profile" })}>
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <strong className="my-month-hours__month">{monthName}</strong>
        <button
          type="button"
          onClick={() => moveMonth(1)}
          disabled={isCurrentMonth}
          aria-label={t("hours.nextMonth", { ns: "profile" })}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {summary === undefined && !error && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {summary !== undefined && !error && (
        <>
          <div className="stat-grid my-month-hours__stats">
            {stats.map(({ key, icon: Icon, label, value, alert }) => (
              <div key={key} className="stat-card">
                <div className={alert ? "stat-card__icon stat-card__icon--alert" : "stat-card__icon stat-card__icon--neutral"}>
                  <Icon size={18} aria-hidden="true" />
                </div>
                <span className="stat-card__label">{label}</span>
                <span className="stat-card__value">{value}</span>
              </div>
            ))}
          </div>

          {forgotten.length > 0 && (
            <p className="my-month-hours__warning" role="status">
              <AlertTriangle size={16} aria-hidden="true" />
              {t("hours.forgotten", { ns: "profile", count: forgotten.length, days: forgotten.map((day) => dayLabel(day.date)).join(", ") })}
            </p>
          )}

          {days.length === 0 ? (
            <p className="form-hint">{t("hours.empty", { ns: "profile" })}</p>
          ) : (
            <div className="report-table-wrapper">
              <table className="report-table my-month-hours__table">
                <thead>
                  <tr>
                    <th>{t("hours.colDay", { ns: "profile" })}</th>
                    <th>{t("hours.colWorked", { ns: "profile" })}</th>
                    <th>{t("hours.colIn", { ns: "profile" })}</th>
                    <th>{t("hours.colOut", { ns: "profile" })}</th>
                    <th>{t("hours.colBreak", { ns: "profile" })}</th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((day) => {
                    const sorted = [...day.entries].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
                    const firstIn = sorted.find((entry) => entry.type === "ENTRADA");
                    const lastOut = [...sorted].reverse().find((entry) => entry.type === "SALIDA");
                    const isLive = (day.liveMinutes ?? 0) > 0;
                    return (
                      <tr key={day.date} className={day.date === today.key ? "my-month-hours__today" : undefined}>
                        <td>{dayLabel(day.date)}</td>
                        <td>
                          <strong>{formatHoursFromMinutes(dayTotal(day))}</strong>
                          {dayOvertime(day) > 0 && (
                            <span className="timesheet-cell__extra">
                              {t("timesheets.extraShort", { ns: "hours", hours: formatHoursFromMinutes(dayOvertime(day)) })}
                            </span>
                          )}
                        </td>
                        <td>{firstIn ? formatTime(firstIn.timestamp) : "—"}</td>
                        <td>
                          {lastOut && !day.hasOpenEntry ? (
                            formatTime(lastOut.timestamp)
                          ) : isLive ? (
                            <span className="status-badge status-badge--success">{t("timesheets.live", { ns: "hours" })}</span>
                          ) : day.hasOpenEntry ? (
                            <span className="status-badge status-badge--warning">{t("hours.noOut", { ns: "profile" })}</span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>{day.lunchMinutes > 0 ? formatHoursFromMinutes(day.lunchMinutes) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="form-hint">{t("hours.hint", { ns: "profile" })}</p>
        </>
      )}
    </section>
  );
}
