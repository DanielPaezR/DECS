import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Users } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MyActivityCard } from "../components/MyActivityCard";
import { PageHeader } from "../components/PageHeader";
import { ShiftPunchCard } from "../components/ShiftPunchCard";
import { useAuth } from "../context/AuthContext";
import { useShiftPunch } from "../hooks/useShiftPunch";
import { monthLong, monthShort, weekdayLong, weekdayShort } from "../i18n/calendarLabels";
import { addDays, dayKey, endOfDay, getWeekDays, isSameDay, startOfDay } from "../utils/calendarDays";
import type { AgendaEvent } from "../types/agenda";
import { applyActivityUpdate, workerTimer } from "../utils/activityTimer";
import type { Activity, ActivityStatus } from "../types/activity";

type ViewMode = "day" | "week";

type DayEntry =
  | { kind: "event"; sortAt: Date; event: AgendaEvent }
  | { kind: "activity"; sortAt: Date; activity: Activity };

// Franja de color a la izquierda de cada card, mismo criterio de colores que
// status-badge--success/--warning/--danger — para que el trabajador ubique
// el estado de un vistazo sin tener que leer el badge de texto.
function stripeClassFor(status: ActivityStatus): string {
  return `activity-card--stripe-${status.toLowerCase()}`;
}

/** Pantalla "Hoy": lo primero que ve el Trabajador de Campo al entrar (ver
 * HomeRedirect) -- marcar entrada arriba de todo, seguido de las actividades
 * (y reuniones/eventos) del dia. Navegacion simple dia a dia, con un toggle
 * a una tira semanal para saltar a otro dia -- a diferencia de Agenda, que
 * sigue siendo el calendario completo (mes/semana, gestion de eventos, etc)
 * para todos los roles. */
export function TodayPage() {
  const { t } = useTranslation(["today", "agenda", "common"]);
  const { user } = useAuth();
  const punch = useShiftPunch();

  const [viewMode, setViewMode] = useState<ViewMode>("day");
  const [refDate, setRefDate] = useState(() => new Date());

  const [events, setEvents] = useState<AgendaEvent[] | null>(null);
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const weekDays = getWeekDays(refDate);
  const from = viewMode === "week" ? weekDays[0] : startOfDay(refDate);
  const to = viewMode === "week" ? endOfDay(weekDays[6]) : endOfDay(refDate);

  async function loadRange() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = { from: from.toISOString(), to: to.toISOString() };
      const [eventsResponse, activitiesResponse] = await Promise.all([
        apiClient.get<{ events: AgendaEvent[] }>("/agenda-events", { params }),
        apiClient.get<{ activities: Activity[] }>("/activities/scheduled", { params }),
      ]);
      setEvents(eventsResponse.data.events);
      setActivities(activitiesResponse.data.activities);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadRange();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from.getTime(), to.getTime()]);

  function handleActivityUpdated(updated: Activity) {
    setActivities((current) => (current ? applyActivityUpdate(current, updated, user?.id) : null));
  }

  const entriesByDay = new Map<string, DayEntry[]>();
  const allEntries: DayEntry[] = [
    ...(events ?? []).map((event) => ({ kind: "event" as const, sortAt: new Date(event.startAt), event })),
    ...(activities ?? [])
      .filter((activity) => activity.scheduledDate)
      .map((activity) => ({ kind: "activity" as const, sortAt: new Date(activity.scheduledDate as string), activity })),
  ];
  for (const entry of allEntries) {
    const key = dayKey(entry.sortAt);
    const list = entriesByDay.get(key) ?? [];
    list.push(entry);
    entriesByDay.set(key, list);
  }
  for (const list of entriesByDay.values()) {
    list.sort((a, b) => a.sortAt.getTime() - b.sortAt.getTime());
  }

  const dayEntries = entriesByDay.get(dayKey(refDate)) ?? [];
  const dayActivities = dayEntries
    .filter((entry): entry is Extract<DayEntry, { kind: "activity" }> => entry.kind === "activity")
    .map((entry) => entry.activity);
  const dayEvents = dayEntries
    .filter((entry): entry is Extract<DayEntry, { kind: "event" }> => entry.kind === "event")
    .map((entry) => entry.event);

  function goToPrevious() {
    setRefDate((current) => addDays(current, viewMode === "week" ? -7 : -1));
  }

  function goToNext() {
    setRefDate((current) => addDays(current, viewMode === "week" ? 7 : 1));
  }

  function goToToday() {
    setRefDate(new Date());
  }

  if (!user) {
    return null;
  }

  if (user.role !== "TRABAJADOR_CAMPO") {
    return <Navigate to="/" replace />;
  }

  const dayLabel = isSameDay(refDate, new Date())
    ? t("nav.todayLabel", { ns: "today" })
    : t("calendar.weekdayDayMonth", {
        ns: "common",
        weekday: weekdayLong(t, refDate),
        day: refDate.getDate(),
        month: monthLong(t, refDate),
      });

  const weekRangeLabel = `${t("calendar.dayMonthShort", { ns: "common", day: weekDays[0].getDate(), month: monthShort(t, weekDays[0]) })} – ${t("calendar.dayMonthShort", { ns: "common", day: weekDays[6].getDate(), month: monthShort(t, weekDays[6]) })}`;

  return (
    <div className="today-page">
      <PageHeader title={t("title", { ns: "today" })} />

      <ShiftPunchCard punch={punch} />

      <div className="agenda-controls">
        <div className="agenda-period-selector">
          <button type="button" className={viewMode === "day" ? "active" : undefined} onClick={() => setViewMode("day")}>
            {t("nav.dayView", { ns: "today" })}
          </button>
          <button type="button" className={viewMode === "week" ? "active" : undefined} onClick={() => setViewMode("week")}>
            {t("nav.weekView", { ns: "today" })}
          </button>
        </div>

        <div className="agenda-nav">
          <button type="button" onClick={goToPrevious} aria-label={t("nav.previous", { ns: "today" })}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" onClick={goToToday}>
            {t("nav.today", { ns: "today" })}
          </button>
          <button type="button" onClick={goToNext} aria-label={t("nav.next", { ns: "today" })}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>

        <span className="agenda-range-label">{viewMode === "week" ? weekRangeLabel : dayLabel}</span>
      </div>

      {viewMode === "week" && (
        <div className="agenda-calendar notranslate" translate="no">
          <div className="agenda-calendar-weekdays">
            {weekDays.map((day) => (
              <span key={dayKey(day)}>{weekdayShort(t, day)}</span>
            ))}
          </div>
          <div className="agenda-calendar-grid">
            {weekDays.map((day) => {
              const key = dayKey(day);
              const count = entriesByDay.get(key)?.length ?? 0;
              const classNames = [
                "agenda-calendar-day",
                isSameDay(day, new Date()) && "agenda-calendar-day--today",
                isSameDay(day, refDate) && "agenda-calendar-day--selected",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <button type="button" key={key} className={classNames} onClick={() => setRefDate(day)}>
                  <span className="agenda-calendar-day-number">{day.getDate()}</span>
                  {count > 0 && <span className="agenda-calendar-day-count">{count}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading && !loadError && (
        <>
          {dayActivities.length === 0 && dayEvents.length === 0 ? (
            <p>{t("dayPanel.empty", { ns: "agenda" })}</p>
          ) : (
            <>
              {dayActivities.length > 0 && (
                <section className="today-activities">
                  <h2 className="section-label">{t("dayPanel.activitiesTitle", { ns: "agenda" })}</h2>
                  <ul className="card-list">
                    {dayActivities.map((activity) => (
                      <MyActivityCard
                        key={activity.id}
                        activity={activity}
                        onActivityUpdated={handleActivityUpdated}
                        className={stripeClassFor(
                          user && workerTimer(activity, user.id)?.state === "paused" ? "PAUSADA" : activity.status,
                        )}
                      />
                    ))}
                  </ul>
                </section>
              )}

              {dayEvents.length > 0 && (
                <section className="today-events">
                  <h2 className="section-label">{t("dayPanel.eventsTitle", { ns: "agenda" })}</h2>
                  <ul className="card-list">
                    {dayEvents.map((event) => (
                      <li key={event.id} className="card agenda-entry-card">
                        <div className="card-header">
                          <span className="card-title">
                            <Users size={16} aria-hidden="true" className="agenda-entry-icon" />
                            {event.title}
                          </span>
                          <span className={`agenda-type-badge agenda-type-badge--${event.type}`}>
                            {t(`type.${event.type}`, { ns: "agenda" })}
                          </span>
                        </div>
                        <span className="card-meta">
                          {new Date(event.startAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                          {event.endAt &&
                            ` – ${new Date(event.endAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`}
                        </span>
                        {event.description && <p className="card-description">{event.description}</p>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
