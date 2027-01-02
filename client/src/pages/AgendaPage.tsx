import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertTriangle, ChevronLeft, ChevronRight, Folder, FolderOpen, Info, Users, X } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { ActivityCreateForm } from "../components/ActivityCreateForm";
import { AgendaActivityCard } from "../components/AgendaActivityCard";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FilterBar } from "../components/FilterBar";
import { MyActivityCard } from "../components/MyActivityCard";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { useMyUnresolvedEmergencies } from "../hooks/useMyUnresolvedEmergencies";
import { translateStatus } from "../i18n/statusLabel";
import { monthLong, monthShort, weekdayLong, weekdayShort } from "../i18n/calendarLabels";
import { isManagerRole, isTopManagerRole } from "../types/auth";
import type { User } from "../types/auth";
import { addDays, dayKey, getWeekDays, isSameDay, startOfWeek } from "../utils/calendarDays";
import { AGENDA_EVENT_TYPES } from "../types/agenda";
import type { AgendaEvent, AgendaEventType } from "../types/agenda";
import { ACTIVITY_STATUSES } from "../types/activity";
import { applyActivityUpdate } from "../utils/activityTimer";
import type { Activity, ActivityStatus } from "../types/activity";
import type { Feature } from "../types/permissions";
import { avatarUrl } from "../utils/cloudinaryUrl";

type Period = "week" | "month";

interface EventFormState {
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  type: AgendaEventType;
  participantIds: string[];
}

const EMPTY_FORM: EventFormState = {
  title: "",
  description: "",
  startAt: "",
  endAt: "",
  type: "REUNION",
  participantIds: [],
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Formato que espera <input type="datetime-local">, en hora local (no UTC). */
function toLocalInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Grid de calendario mensual: siempre semanas completas de lunes a domingo,
 * incluye dias del mes anterior/siguiente para rellenar la primera/ultima
 * semana (se muestran atenuados, ver agenda-calendar-day--outside). */
function getMonthGridDays(refDate: Date): Date[] {
  const firstOfMonth = new Date(refDate.getFullYear(), refDate.getMonth(), 1);
  const lastOfMonth = new Date(refDate.getFullYear(), refDate.getMonth() + 1, 0);
  const gridStart = startOfWeek(firstOfMonth);
  const gridEnd = addDays(startOfWeek(lastOfMonth), 6);
  const totalDays = Math.round((gridEnd.getTime() - gridStart.getTime()) / 86_400_000) + 1;
  return Array.from({ length: totalDays }, (_, i) => addDays(gridStart, i));
}

type AgendaEntry =
  | { kind: "event"; sortAt: Date; event: AgendaEvent }
  | { kind: "activity"; sortAt: Date; activity: Activity };

/** "YYYY-MM-DD" (dayKey) -> fecha local de ese dia. */
function parseDayKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

export function AgendaPage() {
  const { t } = useTranslation(["agenda", "activities", "reports", "common"]);
  const { user, permissions } = useAuth();
  const navigate = useNavigate();

  // Mismo criterio que Layout.tsx: null (todavia no cargo) no oculta nada,
  // para no parpadear ni esconder el link por un error de red pasajero.
  function hasFeature(feature: Feature): boolean {
    return permissions === null || permissions[feature];
  }

  const canManageAgenda = Boolean(user && isManagerRole(user.role));
  const canViewAgenda = Boolean(user && (isManagerRole(user.role) || user.role === "TRABAJADOR_CAMPO"));
  // ADMINISTRADOR/GERENTE son los unicos que ven TODOS los eventos (ver
  // agenda-events.service.ts) — los unicos para quienes tiene sentido el
  // filtro por trabajador, ya que el resto ya ve un conjunto acotado a lo
  // suyo por diseño.
  const canSeeAllAgenda = Boolean(user && isTopManagerRole(user.role));
  const isWorker = user?.role === "TRABAJADOR_CAMPO";
  // Banner destacado mas abajo: Agenda es donde aterriza el Trabajador de
  // Campo al entrar (ver HomeRedirect), asi que es el lugar donde tiene mas
  // sentido que note una emergencia asignada sin depender solo del push o
  // de que note el badge del menu.
  const { unresolvedEmergencies } = useMyUnresolvedEmergencies(isWorker);

  // Dia elegido (?day=) y carpeta de proyecto dentro de ese dia (?project=).
  // Van en la URL para que el boton "atras" del telefono/navegador vuelva de
  // la carpeta a las carpetas del dia, y de ahi al calendario.
  const [searchParams, setSearchParams] = useSearchParams();
  const dayParam = searchParams.get("day");
  // Sin dia elegido, ?project= abre la carpeta con todas las actividades del
  // periodo que se esta mirando (semana o mes).
  const projectFilter = searchParams.get("project") ?? "";
  const selectedDay = dayParam ? parseDayKey(dayParam) : null;
  function setSelectedDay(day: Date | null) {
    if (day) {
      setSearchParams({ day: dayKey(day) });
    } else if (dayParam) {
      setSearchParams({}, { replace: true });
    }
  }
  function openProject(projectId: string) {
    const next: Record<string, string> = {};
    if (dayParam) {
      next.day = dayParam;
    }
    if (projectId) {
      next.project = projectId;
    }
    setSearchParams(next);
  }

  const [period, setPeriod] = useState<Period>("week");
  const [refDate, setRefDate] = useState(() => (dayParam ? parseDayKey(dayParam) : new Date()));

  const [events, setEvents] = useState<AgendaEvent[] | null>(null);
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [users, setUsers] = useState<User[] | null>(null);

  const [filterUserId, setFilterUserId] = useState("");
  const [filterType, setFilterType] = useState<AgendaEventType | "">("");

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [form, setForm] = useState<EventFormState>(EMPTY_FORM);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [isActivityFormOpen, setIsActivityFormOpen] = useState(false);

  // Filtro de estado sobre las actividades del dia seleccionado — solo de
  // lectura sobre lo ya cargado, se resetea cada vez que se elige otro dia.
  const [dayActivityStatusFilter, setDayActivityStatusFilter] = useState<ActivityStatus | "">("");

  const [eventToDelete, setEventToDelete] = useState<AgendaEvent | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const gridDays = period === "week" ? getWeekDays(refDate) : getMonthGridDays(refDate);
  const weekdayLabels = gridDays.slice(0, 7).map((day) => weekdayShort(t, day));
  const from = gridDays[0];
  const lastGridDay = gridDays[gridDays.length - 1];
  const to = new Date(lastGridDay.getFullYear(), lastGridDay.getMonth(), lastGridDay.getDate(), 23, 59, 59, 999);

  async function loadAgenda() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = {
        from: from.toISOString(),
        to: to.toISOString(),
        userId: canSeeAllAgenda && filterUserId ? filterUserId : undefined,
        type: filterType || undefined,
      };
      const [eventsResponse, activitiesResponse] = await Promise.all([
        apiClient.get<{ events: AgendaEvent[] }>("/agenda-events", { params }),
        // Mismo endpoint para todos los roles: Trabajador de Campo ve solo
        // sus propias asignadas (visibilityWhere en el backend), el resto ve
        // todas — Agenda ya no depende de /activities/mine para esto.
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
    void loadAgenda();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from.getTime(), to.getTime(), filterUserId, filterType]);

  useEffect(() => {
    if (!canManageAgenda) {
      return;
    }
    apiClient
      .get<{ users: User[] }>("/auth/users")
      .then((response) => setUsers(response.data.users))
      .catch(() => setUsers([]));
  }, [canManageAgenda]);

  // Candidatos para el selector de participantes: Administrador/Gerente/
  // Supervisor/Trabajador de Campo activos (los roles con acceso a la
  // Agenda), sin contarse a si mismo (el creador ya ve su propio evento).
  const participantCandidates = (users ?? []).filter(
    (candidate) =>
      (isManagerRole(candidate.role) || candidate.role === "TRABAJADOR_CAMPO") &&
      candidate.isActive &&
      candidate.id !== user?.id,
  );

  // Opciones del filtro "trabajador" de FilterBar — a diferencia de
  // participantCandidates, incluye al propio usuario (ADMINISTRADOR/GERENTE
  // puede querer filtrar por sus propios eventos tambien).
  const filterableUsers = (users ?? []).filter(
    (candidate) => (isManagerRole(candidate.role) || candidate.role === "TRABAJADOR_CAMPO") && candidate.isActive,
  );

  const visibleActivities = activities ?? [];
  const visibleEvents = events ?? [];

  const entriesByDay = new Map<string, AgendaEntry[]>();
  const allEntries: AgendaEntry[] = [
    ...visibleEvents.map((event) => ({ kind: "event" as const, sortAt: new Date(event.startAt), event })),
    ...visibleActivities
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

  const selectedDayEntries = selectedDay ? (entriesByDay.get(dayKey(selectedDay)) ?? []) : [];
  const selectedDayEvents = selectedDayEntries
    .filter((entry): entry is Extract<AgendaEntry, { kind: "event" }> => entry.kind === "event")
    .map((entry) => entry.event);
  const selectedDayActivitiesAll = selectedDayEntries
    .filter((entry): entry is Extract<AgendaEntry, { kind: "activity" }> => entry.kind === "activity")
    .map((entry) => entry.activity);
  // Sin dia elegido: todas las actividades del periodo (semana o mes) que se
  // ve en el calendario, sin tener que tocar un dia.
  const periodActivitiesAll = allEntries
    .filter((entry): entry is Extract<AgendaEntry, { kind: "activity" }> => entry.kind === "activity")
    .filter((entry) => entry.sortAt.getTime() >= from.getTime() && entry.sortAt.getTime() <= to.getTime())
    .sort((a, b) => a.sortAt.getTime() - b.sortAt.getTime())
    .map((entry) => entry.activity);
  const scopeActivitiesAll = selectedDay ? selectedDayActivitiesAll : periodActivitiesAll;
  // Carpetas: los proyectos con actividades ese dia o periodo (2 por fila).
  const dayProjectFolders = (() => {
    const byId = new Map<string, { id: string; name: string; total: number; open: number }>();
    for (const activity of scopeActivitiesAll) {
      const id = activity.projectId;
      const folder = byId.get(id) ?? { id, name: activity.project?.name ?? "", total: 0, open: 0 };
      folder.total += 1;
      if (["PENDIENTE", "EN_PROGRESO", "PAUSADA", "RECHAZADA"].includes(activity.status)) {
        folder.open += 1;
      }
      byId.set(id, folder);
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  })();
  const selectedProject = dayProjectFolders.find((folder) => folder.id === projectFilter) ?? null;
  const selectedDayActivities = scopeActivitiesAll.filter(
    (activity) =>
      activity.projectId === projectFilter && (!dayActivityStatusFilter || activity.status === dayActivityStatusFilter),
  );

  const activitiesBlock = (
    <>
              {scopeActivitiesAll.length > 0 && !projectFilter && (
                <section className="agenda-day-section">
                  <h3 className="agenda-day-section-title">{t("dayPanel.activitiesTitle", { ns: "agenda" })}</h3>
                  <ul className="agenda-project-grid agenda-project-grid--day">
                    {dayProjectFolders.map((folder) => (
                      <li key={folder.id}>
                        <button type="button" className="agenda-project-card" onClick={() => openProject(folder.id)}>
                          <Folder size={22} aria-hidden="true" className="agenda-project-card__icon" />
                          <span className="agenda-project-card__name">{folder.name}</span>
                          <span className="agenda-project-card__count">
                            {t("projectFolders.count", { ns: "agenda", count: folder.total })}
                            {folder.open > 0 && ` · ${t("projectFolders.open", { ns: "agenda", count: folder.open })}`}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {projectFilter && (
                <section className="agenda-day-section">
                  <div className="agenda-project-current">
                    <button type="button" className="agenda-project-back" onClick={() => openProject("")}>
                      <ChevronLeft size={18} aria-hidden="true" /> {selectedDay ? t("projectFolders.backToDay", { ns: "agenda" }) : t("projectFolders.backToPeriod", { ns: "agenda" })}
                    </button>
                    <strong className="agenda-project-current__name">
                      <FolderOpen size={18} aria-hidden="true" />{" "}
                      {selectedProject?.name ?? t("projectFolders.noActivities", { ns: "agenda" })}
                    </strong>
                  </div>
                  {selectedProject && (
                    <div className="agenda-day-section-header">
                      <h3 className="agenda-day-section-title">{t("dayPanel.activitiesTitle", { ns: "agenda" })}</h3>
                      <label className="agenda-day-status-filter">
                        {t("dayPanel.statusFilterLabel", { ns: "agenda" })}
                        <select
                          value={dayActivityStatusFilter}
                          onChange={(event) => setDayActivityStatusFilter(event.target.value as ActivityStatus | "")}
                        >
                          <option value="">{t("dayPanel.statusFilterAll", { ns: "agenda" })}</option>
                          {ACTIVITY_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {translateStatus(t, "common", "activityStatus", status)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  {selectedProject && selectedDayActivities.length === 0 ? (
                    <p>{t("dayPanel.noActivitiesForStatus", { ns: "agenda" })}</p>
                  ) : (
                    <ul className="card-list">
                      {selectedDayActivities.map((activity) =>
                        isWorker || activity.assignments?.some((assignment) => assignment.userId === user?.id) ? (
                          <MyActivityCard key={activity.id} activity={activity} onActivityUpdated={handleActivityUpdated} hideProject />
                        ) : (
                          <AgendaActivityCard key={activity.id} activity={activity} onChanged={() => loadAgenda()} />
                        ),
                      )}
                    </ul>
                  )}
                  <button type="button" className="agenda-project-back agenda-project-back--bottom" onClick={() => openProject("")}>
                    <ChevronLeft size={18} aria-hidden="true" /> {selectedDay ? t("projectFolders.backToDay", { ns: "agenda" }) : t("projectFolders.backToPeriod", { ns: "agenda" })}
                  </button>
                </section>
              )}

    </>
  );

  function goToPrevious() {
    setSelectedDay(null);
    setRefDate((current) =>
      period === "week" ? addDays(current, -7) : new Date(current.getFullYear(), current.getMonth() - 1, 1),
    );
  }

  function goToNext() {
    setSelectedDay(null);
    setRefDate((current) =>
      period === "week" ? addDays(current, 7) : new Date(current.getFullYear(), current.getMonth() + 1, 1),
    );
  }

  function goToToday() {
    setSelectedDay(null);
    setRefDate(new Date());
  }

  function changePeriod(next: Period) {
    setSelectedDay(null);
    setPeriod(next);
  }

  function selectDay(day: Date) {
    setDayActivityStatusFilter("");
    setSelectedDay(day);
  }

  function canEditEvent(event: AgendaEvent): boolean {
    return Boolean(user && (isTopManagerRole(user.role) || event.createdById === user.id));
  }

  /** El dia elegido en el calendario, a la hora de ahora (el boton de arriba
   * "Nuevo evento" crea el evento en el dia que se esta mirando). */
  function withCurrentTime(day: Date): Date {
    const now = new Date();
    const result = new Date(day);
    result.setHours(now.getHours(), now.getMinutes(), 0, 0);
    return result;
  }

  function openCreateForm(prefillDate?: Date) {
    setSelectedDay(null);
    setEditingEventId(null);
    setForm({ ...EMPTY_FORM, startAt: toLocalInputValue(prefillDate ?? new Date()) });
    setFormError(null);
    setIsFormOpen(true);
  }

  function openEditForm(event: AgendaEvent) {
    setSelectedDay(null);
    setEditingEventId(event.id);
    setForm({
      title: event.title,
      description: event.description ?? "",
      startAt: toLocalInputValue(new Date(event.startAt)),
      endAt: event.endAt ? toLocalInputValue(new Date(event.endAt)) : "",
      type: event.type,
      participantIds: event.participants.map((participant) => participant.id),
    });
    setFormError(null);
    setIsFormOpen(true);
  }

  function toggleParticipant(userId: string) {
    setForm((current) => ({
      ...current,
      participantIds: current.participantIds.includes(userId)
        ? current.participantIds.filter((id) => id !== userId)
        : [...current.participantIds, userId],
    }));
  }

  async function handleSubmit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    setFormError(null);
    setIsSubmitting(true);
    try {
      const payload = {
        title: form.title,
        description: form.description || undefined,
        startAt: new Date(form.startAt).toISOString(),
        endAt: form.endAt ? new Date(form.endAt).toISOString() : null,
        type: form.type,
        participantIds: form.participantIds,
      };
      if (editingEventId) {
        await apiClient.patch(`/agenda-events/${editingEventId}`, payload);
      } else {
        await apiClient.post("/agenda-events", payload);
      }
      setIsFormOpen(false);
      await loadAgenda();
    } catch (error) {
      setFormError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  function confirmDelete(event: AgendaEvent) {
    setSelectedDay(null);
    setEventToDelete(event);
  }

  async function handleDelete() {
    if (!eventToDelete) {
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await apiClient.delete(`/agenda-events/${eventToDelete.id}`);
      setEventToDelete(null);
      await loadAgenda();
    } catch (error) {
      setDeleteError(translateApiError(t, error));
    } finally {
      setIsDeleting(false);
    }
  }

  function handleActivityUpdated(updated: Activity) {
    setActivities((current) => (current ? applyActivityUpdate(current, updated, user?.id) : null));
  }

  if (!user) {
    return null;
  }

  if (!canViewAgenda) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="agenda-page">
      <PageHeader title={t("title", { ns: "agenda" })}>
        {canManageAgenda && (
          <button type="button" className="button-secondary" onClick={() => openCreateForm(selectedDay ? withCurrentTime(selectedDay) : undefined)}>
            {t("createButton", { ns: "agenda" })}
          </button>
        )}
        {canManageAgenda && (
          <button type="button" onClick={() => setIsActivityFormOpen(true)}>
            {t("createButton", { ns: "activities" })}
          </button>
        )}
        {isTopManagerRole(user.role) && hasFeature("REPORTES") && (
          <button type="button" className="button-secondary" onClick={() => navigate("/reports/activities")}>
            {t("activitiesReport.title", { ns: "reports" })}
          </button>
        )}
      </PageHeader>

      {isWorker && unresolvedEmergencies.length > 0 && (
        <motion.div
          className="emergency-alert-banner"
          role="alert"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        >
          <AlertTriangle size={22} className="emergency-alert-banner-icon" aria-hidden="true" />
          <div className="emergency-alert-banner-body">
            <span className="emergency-alert-banner-title">
              {t("emergencyAlert.title", { ns: "agenda", count: unresolvedEmergencies.length })}
            </span>
            <span className="emergency-alert-banner-list">
              {unresolvedEmergencies.map((emergency) => emergency.title).join(" · ")}
            </span>
          </div>
          <button
            type="button"
            className="emergency-alert-banner-button"
            onClick={() => navigate("/my-emergencies")}
          >
            {t("emergencyAlert.viewButton", { ns: "agenda" })}
          </button>
        </motion.div>
      )}

      {/* Nota de quien ve que eventos: le sirve a gestion, al tecnico solo le ocupa pantalla. */}
      {canManageAgenda && (
        <details className="agenda-shared-note">
          <summary>
            <Info size={16} aria-hidden="true" />
            {t("sharedNoteToggle", { ns: "agenda" })}
          </summary>
          <p>{t("sharedNote", { ns: "agenda" })}</p>
        </details>
      )}

      <div className="agenda-controls">
        <div className="agenda-period-selector">
          <button
            type="button"
            className={period === "week" ? "active" : undefined}
            onClick={() => changePeriod("week")}
          >
            {t("period.week", { ns: "agenda" })}
          </button>
          <button
            type="button"
            className={period === "month" ? "active" : undefined}
            onClick={() => changePeriod("month")}
          >
            {t("period.month", { ns: "agenda" })}
          </button>
        </div>

        <div className="agenda-nav">
          <button type="button" onClick={goToPrevious} aria-label={t("nav.previous", { ns: "agenda" })}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" onClick={goToToday}>
            {t("nav.today", { ns: "agenda" })}
          </button>
          <button type="button" onClick={goToNext} aria-label={t("nav.next", { ns: "agenda" })}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>

        <span className="agenda-range-label">
          {period === "week"
            ? `${t("calendar.dayMonthShort", { ns: "common", day: gridDays[0].getDate(), month: monthShort(t, gridDays[0]) })} – ${t("calendar.dayMonthShort", { ns: "common", day: gridDays[6].getDate(), month: monthShort(t, gridDays[6]) })}, ${gridDays[6].getFullYear()}`
            : t("calendar.monthYear", { ns: "common", month: monthLong(t, refDate), year: refDate.getFullYear() })}
        </span>
      </div>

      {/* El tecnico solo ve lo suyo: los filtros le ocupan media pantalla sin servirle. */}
      {canManageAgenda && (
      <FilterBar
        onClear={() => {
          setFilterUserId("");
          setFilterType("");
        }}
      >
        {canSeeAllAgenda && (
          <label>
            {t("filters.userLabel", { ns: "agenda" })}
            <select value={filterUserId} onChange={(event) => setFilterUserId(event.target.value)}>
              <option value="">{t("filters.allUsers", { ns: "agenda" })}</option>
              {filterableUsers.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("filters.typeLabel", { ns: "agenda" })}
          <select value={filterType} onChange={(event) => setFilterType(event.target.value as AgendaEventType | "")}>
            <option value="">{t("filters.allTypes", { ns: "agenda" })}</option>
            {AGENDA_EVENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {t(`type.${value}`, { ns: "agenda" })}
              </option>
            ))}
          </select>
        </label>
      </FilterBar>
      )}

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading && !loadError && (
        <div className="agenda-calendar notranslate" translate="no">
          <div className="agenda-calendar-weekdays">
            {weekdayLabels.map((label, index) => (
              <span key={`${label}-${index}`}>{label}</span>
            ))}
          </div>
          <div className="agenda-calendar-grid">
            {gridDays.map((day) => {
              const key = dayKey(day);
              const dayEntries = entriesByDay.get(key) ?? [];
              const classNames = [
                "agenda-calendar-day",
                period === "month" && day.getMonth() !== refDate.getMonth() && "agenda-calendar-day--outside",
                isSameDay(day, new Date()) && "agenda-calendar-day--today",
                selectedDay && isSameDay(day, selectedDay) && "agenda-calendar-day--selected",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <button type="button" key={key} className={classNames} onClick={() => selectDay(day)}>
                  <span className="agenda-calendar-day-number">{day.getDate()}</span>
                  {dayEntries.length > 0 && <span className="agenda-calendar-day-count">{dayEntries.length}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!selectedDay && !isLoading && activities && (
        <section className="agenda-day-panel" aria-labelledby="agenda-period-panel-title">
          <div className="agenda-day-panel-header">
            <h2 id="agenda-period-panel-title">
              {period === "week"
                ? t("periodPanel.weekTitle", { ns: "agenda" })
                : t("periodPanel.monthTitle", { ns: "agenda", month: monthLong(t, refDate) })}
            </h2>
          </div>
          <p className="form-hint">{t("periodPanel.hint", { ns: "agenda" })}</p>
          {periodActivitiesAll.length === 0 ? <p>{t("periodPanel.empty", { ns: "agenda" })}</p> : activitiesBlock}
        </section>
      )}

      {selectedDay && (
        <section className="agenda-day-panel" aria-labelledby="agenda-day-panel-title">
          <div className="agenda-day-panel-header">
            <h2 id="agenda-day-panel-title">
              {t("calendar.weekdayDayMonth", {
                ns: "common",
                weekday: weekdayLong(t, selectedDay),
                day: selectedDay.getDate(),
                month: monthLong(t, selectedDay),
              })}
            </h2>
            <button type="button" onClick={() => setSelectedDay(null)} aria-label={t("actions.close", { ns: "common" })}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          {selectedDayEvents.length === 0 && selectedDayActivitiesAll.length === 0 ? (
            <p>{t("dayPanel.empty", { ns: "agenda" })}</p>
          ) : (
            <>
              {activitiesBlock}

              {selectedDayEvents.length > 0 && !projectFilter && (
                <section className="agenda-day-section">
                  <h3 className="agenda-day-section-title">{t("dayPanel.eventsTitle", { ns: "agenda" })}</h3>
                  <ul className="card-list">
                    {selectedDayEvents.map((event) => (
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
                          {new Date(event.startAt).toLocaleTimeString(undefined, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          {event.endAt &&
                            ` – ${new Date(event.endAt).toLocaleTimeString(undefined, {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}`}
                        </span>
                        <span className="card-meta">
                          {t("createdByLabel", { ns: "agenda" })}: {event.createdBy.name}
                        </span>
                        {event.description && <p className="card-description">{event.description}</p>}

                        {event.participants.length > 0 && (
                          <div className="agenda-participant-list">
                            {event.participants.map((participant) =>
                              participant.photoUrl ? (
                                <img
                                  key={participant.id}
                                  src={avatarUrl(participant.photoUrl)}
                                  alt={participant.name}
                                  loading="lazy"
                                  title={participant.name}
                                  className="agenda-participant-avatar"
                                />
                              ) : (
                                <span
                                  key={participant.id}
                                  title={participant.name}
                                  className="agenda-participant-avatar agenda-participant-avatar--placeholder"
                                >
                                  {participant.name.charAt(0).toUpperCase()}
                                </span>
                              ),
                            )}
                          </div>
                        )}

                        {canEditEvent(event) && (
                          <div className="card-actions">
                            <button type="button" onClick={() => openEditForm(event)}>
                              {t("actions.edit", { ns: "common" })}
                            </button>
                            <button type="button" className="danger-button" onClick={() => confirmDelete(event)}>
                              {t("actions.delete", { ns: "common" })}
                            </button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </section>
      )}

      {isActivityFormOpen && (
        <div className="modal-overlay" role="presentation" onClick={() => setIsActivityFormOpen(false)}>
          <ActivityCreateForm
            className="modal-panel agenda-form-panel inline-form"
            initialScheduledDate={toLocalInputValue(selectedDay ?? new Date())}
            onCreated={async () => {
              setIsActivityFormOpen(false);
              await loadAgenda();
            }}
            onCancel={() => setIsActivityFormOpen(false)}
          />
        </div>
      )}

      {isFormOpen && (
        <div className="modal-overlay" role="presentation" onClick={() => setIsFormOpen(false)}>
          <form
            className="modal-panel agenda-form-panel inline-form"
            onSubmit={(event) => void handleSubmit(event)}
            onClick={(event) => event.stopPropagation()}
          >
            <h2>{editingEventId ? t("editFormTitle", { ns: "agenda" }) : t("createFormTitle", { ns: "agenda" })}</h2>
            <label>
              {t("form.titleLabel", { ns: "agenda" })}
              <input
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
                required
                minLength={1}
              />
            </label>
            <label>
              {t("form.descriptionLabel", { ns: "agenda" })}
              <textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </label>
            <label>
              {t("form.startAtLabel", { ns: "agenda" })}
              <input
                type="datetime-local"
                value={form.startAt}
                onChange={(event) => setForm({ ...form, startAt: event.target.value })}
                required
              />
            </label>
            <label>
              {t("form.endAtLabel", { ns: "agenda" })}
              <input
                type="datetime-local"
                value={form.endAt}
                onChange={(event) => setForm({ ...form, endAt: event.target.value })}
              />
            </label>
            <label>
              {t("form.typeLabel", { ns: "agenda" })}
              <select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as AgendaEventType })}>
                {AGENDA_EVENT_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {t(`type.${value}`, { ns: "agenda" })}
                  </option>
                ))}
              </select>
            </label>
            <div className="agenda-participants-field">
              <span className="agenda-participants-field-label">{t("form.participantsLabel", { ns: "agenda" })}</span>
              <p className="agenda-participants-help">{t("form.participantsHelp", { ns: "agenda" })}</p>
              {participantCandidates.length === 0 ? (
                <p className="agenda-participants-empty">{t("form.noParticipantOptions", { ns: "agenda" })}</p>
              ) : (
                <ul className="assign-workers-list">
                  {participantCandidates.map((candidate) => (
                    <li key={candidate.id}>
                      <label className="assign-workers-option">
                        <input
                          type="checkbox"
                          checked={form.participantIds.includes(candidate.id)}
                          onChange={() => toggleParticipant(candidate.id)}
                        />
                        {candidate.name}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {formError && (
              <p className="form-error" role="alert">
                {formError}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" disabled={isSubmitting}>
                {isSubmitting ? t("form.saving", { ns: "agenda" }) : t("form.save", { ns: "agenda" })}
              </button>
              <button type="button" onClick={() => setIsFormOpen(false)}>
                {t("actions.cancel", { ns: "common" })}
              </button>
            </div>
          </form>
        </div>
      )}

      {eventToDelete && (
        <ConfirmDialog
          title={t("deleteTitle", { ns: "agenda" })}
          message={t("deleteMessage", { ns: "agenda", title: eventToDelete.title })}
          confirmLabel={t("actions.delete", { ns: "common" })}
          isConfirming={isDeleting}
          error={deleteError}
          onConfirm={() => void handleDelete()}
          onCancel={() => {
            setEventToDelete(null);
            setDeleteError(null);
          }}
        />
      )}
    </div>
  );
}
