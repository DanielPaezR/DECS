import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Hammer, Users, X } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FilterBar } from "../components/FilterBar";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { isManagerRole, isTopManagerRole } from "../types/auth";
import type { User } from "../types/auth";
import { AGENDA_EVENT_TYPES } from "../types/agenda";
import type { AgendaEvent, AgendaEventType, ScheduledActivity } from "../types/agenda";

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

function startOfWeek(date: Date): Date {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = result.getDay();
  // Semana de lunes a domingo.
  const diff = day === 0 ? -6 : 1 - day;
  result.setDate(result.getDate() + diff);
  return result;
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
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
  | { kind: "activity"; sortAt: Date; activity: ScheduledActivity };

export function AgendaPage() {
  const { t } = useTranslation(["agenda", "common"]);
  const { user } = useAuth();

  const canManageAgenda = Boolean(user && isManagerRole(user.role));
  const canViewAgenda = Boolean(user && (isManagerRole(user.role) || user.role === "TRABAJADOR_CAMPO"));
  // ADMINISTRADOR/GERENTE son los unicos que ven TODOS los eventos (ver
  // agenda-events.service.ts) — los unicos para quienes tiene sentido el
  // filtro por trabajador, ya que el resto ya ve un conjunto acotado a lo
  // suyo por diseño.
  const canSeeAllAgenda = Boolean(user && isTopManagerRole(user.role));

  const [refDate, setRefDate] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);

  const [events, setEvents] = useState<AgendaEvent[] | null>(null);
  const [activities, setActivities] = useState<ScheduledActivity[] | null>(null);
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

  const [eventToDelete, setEventToDelete] = useState<AgendaEvent | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const gridDays = useMemo(() => getMonthGridDays(refDate), [refDate]);
  const weekdayLabels = useMemo(
    () => gridDays.slice(0, 7).map((day) => day.toLocaleDateString(undefined, { weekday: "short" })),
    [gridDays],
  );
  const from = gridDays[0];
  const to = useMemo(() => {
    const last = gridDays[gridDays.length - 1];
    return new Date(last.getFullYear(), last.getMonth(), last.getDate(), 23, 59, 59, 999);
  }, [gridDays]);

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
        // Actividades de proyecto: solo para los roles de gestion (mismo
        // gateo que el endpoint en el backend) — la agenda de Trabajador de
        // Campo es su agenda personal (eventos), no el feed de actividades
        // de toda la empresa (eso ya vive en "Mis actividades").
        canManageAgenda
          ? apiClient.get<{ activities: ScheduledActivity[] }>("/activities/scheduled", { params })
          : Promise.resolve({ data: { activities: [] as ScheduledActivity[] } }),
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
  }, [from.getTime(), to.getTime(), canManageAgenda, filterUserId, filterType]);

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
  const participantCandidates = useMemo(
    () =>
      (users ?? []).filter(
        (candidate) =>
          (isManagerRole(candidate.role) || candidate.role === "TRABAJADOR_CAMPO") &&
          candidate.isActive &&
          candidate.id !== user?.id,
      ),
    [users, user?.id],
  );

  // Opciones del filtro "trabajador" de FilterBar — a diferencia de
  // participantCandidates, incluye al propio usuario (ADMINISTRADOR/GERENTE
  // puede querer filtrar por sus propios eventos tambien).
  const filterableUsers = useMemo(
    () => (users ?? []).filter((candidate) => (isManagerRole(candidate.role) || candidate.role === "TRABAJADOR_CAMPO") && candidate.isActive),
    [users],
  );

  const entriesByDay = useMemo(() => {
    const map = new Map<string, AgendaEntry[]>();
    const all: AgendaEntry[] = [
      ...(events ?? []).map((event) => ({ kind: "event" as const, sortAt: new Date(event.startAt), event })),
      ...(activities ?? []).map((activity) => ({
        kind: "activity" as const,
        sortAt: new Date(activity.scheduledDate),
        activity,
      })),
    ];

    for (const entry of all) {
      const key = dayKey(entry.sortAt);
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }

    for (const list of map.values()) {
      list.sort((a, b) => a.sortAt.getTime() - b.sortAt.getTime());
    }

    return map;
  }, [events, activities]);

  const selectedDayEntries = selectedDay ? (entriesByDay.get(dayKey(selectedDay)) ?? []) : [];

  function goToPrevious() {
    setSelectedDay(null);
    setRefDate((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1));
  }

  function goToNext() {
    setSelectedDay(null);
    setRefDate((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1));
  }

  function goToToday() {
    setSelectedDay(null);
    setRefDate(new Date());
  }

  function canEditEvent(event: AgendaEvent): boolean {
    return Boolean(user && (isTopManagerRole(user.role) || event.createdById === user.id));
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
          <button type="button" onClick={() => openCreateForm()}>
            {t("createButton", { ns: "agenda" })}
          </button>
        )}
      </PageHeader>

      <p className="agenda-shared-note">{t("sharedNote", { ns: "agenda" })}</p>

      <div className="agenda-controls">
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
          {refDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
        </span>
      </div>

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

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading && !loadError && (
        <div className="agenda-calendar">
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
                day.getMonth() !== refDate.getMonth() && "agenda-calendar-day--outside",
                isSameDay(day, new Date()) && "agenda-calendar-day--today",
                selectedDay && isSameDay(day, selectedDay) && "agenda-calendar-day--selected",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <button type="button" key={key} className={classNames} onClick={() => setSelectedDay(day)}>
                  <span className="agenda-calendar-day-number">{day.getDate()}</span>
                  {dayEntries.length > 0 && <span className="agenda-calendar-day-count">{dayEntries.length}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {selectedDay && (
        <div className="modal-overlay" role="presentation" onClick={() => setSelectedDay(null)}>
          <div
            className="modal-panel agenda-day-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="agenda-day-panel-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="agenda-day-panel-header">
              <h2 id="agenda-day-panel-title">
                {selectedDay.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
              </h2>
              <button type="button" onClick={() => setSelectedDay(null)} aria-label={t("actions.close", { ns: "common" })}>
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            {canManageAgenda && (
              <button type="button" className="agenda-day-panel-create" onClick={() => openCreateForm(selectedDay)}>
                {t("createForDayButton", { ns: "agenda" })}
              </button>
            )}

            {selectedDayEntries.length === 0 ? (
              <p>{t("dayPanel.empty", { ns: "agenda" })}</p>
            ) : (
              <ul className="card-list">
                {selectedDayEntries.map((entry) =>
                  entry.kind === "event" ? (
                    <li key={`event-${entry.event.id}`} className="card agenda-entry-card">
                      <div className="card-header">
                        <span className="card-title">
                          <Users size={16} aria-hidden="true" className="agenda-entry-icon" />
                          {entry.event.title}
                        </span>
                        <span className={`agenda-type-badge agenda-type-badge--${entry.event.type}`}>
                          {t(`type.${entry.event.type}`, { ns: "agenda" })}
                        </span>
                      </div>
                      <span className="card-meta">
                        {new Date(entry.event.startAt).toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        {entry.event.endAt &&
                          ` – ${new Date(entry.event.endAt).toLocaleTimeString(undefined, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}`}
                      </span>
                      <span className="card-meta">
                        {t("createdByLabel", { ns: "agenda" })}: {entry.event.createdBy.name}
                      </span>
                      {entry.event.description && <p className="card-description">{entry.event.description}</p>}

                      {entry.event.participants.length > 0 && (
                        <div className="agenda-participant-list">
                          {entry.event.participants.map((participant) =>
                            participant.photoUrl ? (
                              <img
                                key={participant.id}
                                src={participant.photoUrl}
                                alt={participant.name}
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

                      {canEditEvent(entry.event) && (
                        <div className="card-actions">
                          <button type="button" onClick={() => openEditForm(entry.event)}>
                            {t("actions.edit", { ns: "common" })}
                          </button>
                          <button type="button" className="danger-button" onClick={() => confirmDelete(entry.event)}>
                            {t("actions.delete", { ns: "common" })}
                          </button>
                        </div>
                      )}
                    </li>
                  ) : (
                    <li key={`activity-${entry.activity.id}`} className="card agenda-entry-card agenda-entry-card--activity">
                      <div className="card-header">
                        <span className="card-title">
                          <Hammer size={16} aria-hidden="true" className="agenda-entry-icon" />
                          {entry.activity.title}
                        </span>
                        <span className="agenda-type-badge agenda-type-badge--ACTIVITY">
                          {t("activityBadge", { ns: "agenda" })}
                        </span>
                      </div>
                      <span className="card-meta">
                        {new Date(entry.activity.scheduledDate).toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <span className="card-meta">
                        <Link to={`/projects/${entry.activity.projectId}`}>{entry.activity.project.name}</Link>
                      </span>
                    </li>
                  ),
                )}
              </ul>
            )}
          </div>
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
