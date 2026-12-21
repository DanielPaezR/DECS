import { isFinishedActivityStatus } from "../types/activity";
import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, ListChecks, Pencil, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { FilterBar } from "../components/FilterBar";
import { HistoryFilters } from "../components/HistoryFilters";
import { PageHeader } from "../components/PageHeader";
import { translateStatus } from "../i18n/statusLabel";
import type { ActivityCategory, ActivityPauseReason, ActivityStatus } from "../types/activity";
import { formatClockTime } from "../utils/activityTimer";
import { formatHoursFromMinutes } from "../utils/formatHours";
import { EMPTY_HISTORY_FILTER, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";
import { downloadWorkLogExport } from "../utils/reportExport";
import type { ReportExportFormat } from "../utils/reportExport";

/** Una fila por tecnico y actividad (cada uno lleva su propio tiempo). */
interface WorkLogRow {
  id: string;
  activityId: string;
  day: string;
  title: string;
  description: string | null;
  status: ActivityStatus;
  category: ActivityCategory | null;
  startedAt: string | null;
  completedAt: string | null;
  minutes: number | null;
  pausedMinutes: number;
  pauses: { pausedAt: string; resumedAt: string | null; reason: ActivityPauseReason; automatic: boolean }[];
  /** Tiempo en que al menos un tecnico estaba trabajando (igual en todas las filas de la actividad). */
  activityMinutes: number | null;
  project: { id: string; name: string };
  client: { id: string; name: string } | null;
  workers: { id: string; name: string }[];
}

interface Option {
  id: string;
  name: string;
}

function uniqueSorted(options: Option[]): Option[] {
  const map = new Map<string, string>();
  for (const option of options) {
    map.set(option.id, option.name);
  }
  return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

function formatDay(day: string): string {
  if (!day) {
    return "—";
  }
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** ISO -> "YYYY-MM-DDTHH:mm" en hora de Aruba (UTC-4 fijo) para <input type="datetime-local">. */
function toArubaInput(iso: string | null): string {
  if (!iso) {
    return "";
  }
  return new Date(new Date(iso).getTime() - 4 * 3600_000).toISOString().slice(0, 16);
}

function fromArubaInput(value: string): string | null {
  return value ? new Date(`${value}:00-04:00`).toISOString() : null;
}

/** Rango (from/to) que corresponde al filtro del calendario, para la descarga. */
function filterRange(filter: HistoryFilterValue): { from?: string; to?: string } {
  if (filter.day) {
    return { from: filter.day, to: filter.day };
  }
  if (filter.month) {
    const [year, month] = filter.month.split("-").map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    return { from: `${filter.month}-01`, to: `${filter.month}-${String(lastDay).padStart(2, "0")}` };
  }
  return {};
}

/**
 * Registro de trabajos: la tabla que se llenaba a mano con lo que mandaban
 * al grupo (quien, dia, proyecto, cliente, de que hora a que hora, zona,
 * actividad). Sale sola de Iniciar/Terminar de cada actividad, y se puede
 * filtrar para ver cuantas horas lleva un proyecto contra lo cobrado.
 */
export function WorkLogPage() {
  const { t } = useTranslation(["reports", "activities", "common"]);
  const [rows, setRows] = useState<WorkLogRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);
  const [projectId, setProjectId] = useState("");
  const [workerId, setWorkerId] = useState("");
  const [clientId, setClientId] = useState("");
  const [busyFormat, setBusyFormat] = useState<ReportExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const editPanelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    apiClient
      .get<{ rows: WorkLogRow[] }>("/work-log")
      .then((response) => setRows(response.data.rows))
      .catch((error: unknown) => setLoadError(translateApiError(t, error)));
  }, [t]);

  const projects = useMemo(() => uniqueSorted((rows ?? []).map((row) => row.project)), [rows]);
  const workers = useMemo(() => uniqueSorted((rows ?? []).flatMap((row) => row.workers)), [rows]);
  const clients = useMemo(
    () => uniqueSorted((rows ?? []).flatMap((row) => (row.client ? [row.client] : []))),
    [rows],
  );

  // Filas que pasan los filtros de proyecto/tecnico/cliente (el calendario
  // cuenta sobre estas, para que muestre los dias de ese proyecto).
  const scoped = useMemo(
    () =>
      (rows ?? []).filter(
        (row) =>
          (!projectId || row.project.id === projectId) &&
          (!clientId || row.client?.id === clientId) &&
          (!workerId || row.workers.some((worker) => worker.id === workerId)),
      ),
    [rows, projectId, clientId, workerId],
  );

  const visible = useMemo(
    () =>
      scoped.filter((row) =>
        matchesHistory(filter, row.day, [
          row.title,
          row.description,
          row.project.name,
          row.client?.name,
          ...row.workers.map((worker) => worker.name),
        ]),
      ),
    [scoped, filter],
  );

  const totals = useMemo(() => {
    let minutes = 0;
    let manMinutes = 0;
    let withoutTimes = 0;
    // Horas de la actividad una sola vez; horas-hombre = suma de cada tecnico.
    const seen = new Set<string>();
    const byProject = new Map<string, { name: string; client: string; count: number; minutes: number; manMinutes: number }>();
    for (const row of visible) {
      const rowMinutes = row.minutes ?? 0;
      const firstOfActivity = !seen.has(row.activityId);
      seen.add(row.activityId);
      if (row.minutes === null) {
        withoutTimes += 1;
      }
      if (firstOfActivity) {
        minutes += row.activityMinutes ?? 0;
      }
      manMinutes += rowMinutes;
      const entry = byProject.get(row.project.id) ?? {
        name: row.project.name,
        client: row.client?.name ?? "—",
        count: 0,
        minutes: 0,
        manMinutes: 0,
      };
      if (firstOfActivity) {
        entry.count += 1;
        entry.minutes += row.activityMinutes ?? 0;
      }
      entry.manMinutes += rowMinutes;
      byProject.set(row.project.id, entry);
    }
    return {
      minutes,
      manMinutes,
      withoutTimes,
      activities: seen.size,
      byProject: [...byProject.entries()]
        .map(([id, entry]) => ({ id, ...entry }))
        .sort((a, b) => b.minutes - a.minutes),
    };
  }, [visible]);

  function clearFilters() {
    setProjectId("");
    setWorkerId("");
    setClientId("");
    setFilter(EMPTY_HISTORY_FILTER);
  }

  async function handleDownload(format: ReportExportFormat) {
    setExportError(null);
    setBusyFormat(format);
    const message = await downloadWorkLogExport(t, {
      ...filterRange(filter),
      projectId: projectId || undefined,
      workerId: workerId || undefined,
      clientId: clientId || undefined,
      q: filter.search.trim() || undefined,
      format,
    });
    setExportError(message);
    setBusyFormat(null);
  }

  function startEditing(row: WorkLogRow) {
    setEditingId(row.id);
    setEditStart(toArubaInput(row.startedAt));
    setEditEnd(toArubaInput(row.completedAt));
    setEditError(null);
  }

  async function saveEditing(row: WorkLogRow) {
    setIsSaving(true);
    setEditError(null);
    try {
      const response = await apiClient.patch<{ rows: WorkLogRow[] }>(`/work-log/${row.activityId}`, {
        userId: row.workers[0]?.id ?? null,
        startedAt: fromArubaInput(editStart),
        completedAt: isFinishedActivityStatus(row.status) ? fromArubaInput(editEnd) : null,
      });
      // La correccion cambia la duracion de la actividad en todas sus filas.
      const updated = new Map(response.data.rows.map((item) => [item.id, item]));
      setRows((current) => current?.map((item) => updated.get(item.id) ?? item) ?? null);
      setEditingId(null);
    } catch (error) {
      setEditError(translateApiError(t, error));
    } finally {
      setIsSaving(false);
    }
  }

  const editingRow = editingId ? (rows ?? []).find((row) => row.id === editingId) ?? null : null;

  useEffect(() => {
    if (editingId) {
      editPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [editingId]);

  const selectedProject = projectId ? projects.find((project) => project.id === projectId) : null;

  return (
    <div className="work-log-page">
      <PageHeader title={t("workLog.title")}>
        <div className="stock-report-buttons stock-report-buttons--compact">
          <button type="button" disabled={busyFormat !== null || !rows} onClick={() => void handleDownload("xlsx")}>
            {busyFormat === "xlsx" ? t("downloading", { ns: "stock" }) : t("reportExcel", { ns: "stock" })}
          </button>
          <button type="button" disabled={busyFormat !== null || !rows} onClick={() => void handleDownload("pdf")}>
            {busyFormat === "pdf" ? t("downloading", { ns: "stock" }) : t("reportPdf", { ns: "stock" })}
          </button>
        </div>
      </PageHeader>

      <p className="page-intro">{t("workLog.intro")}</p>
      {exportError && (
        <p className="form-error" role="alert">
          {exportError}
        </p>
      )}

      <FilterBar onClear={clearFilters}>
        <label>
          {t("workLog.projectLabel")}
          <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">{t("workLog.allProjects")}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("workLog.workerLabel")}
          <select value={workerId} onChange={(event) => setWorkerId(event.target.value)}>
            <option value="">{t("workLog.allWorkers")}</option>
            {workers.map((worker) => (
              <option key={worker.id} value={worker.id}>
                {worker.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("workLog.clientLabel")}
          <select value={clientId} onChange={(event) => setClientId(event.target.value)}>
            <option value="">{t("workLog.allClients")}</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
      </FilterBar>

      <HistoryFilters
        value={filter}
        onChange={setFilter}
        placeholder={t("workLog.searchPlaceholder")}
        dates={scoped.map((row) => row.day)}
      />

      {!rows && !loadError && <p className="page-loading">{t("loading", { ns: "common" })}</p>}
      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {rows && (
        <>
          <div className="stat-grid work-log-stats">
            <div className="stat-card">
              <div className="stat-card__icon">
                <Clock size={20} aria-hidden="true" />
              </div>
              <span className="stat-card__label">
                {selectedProject ? t("workLog.totalInProject", { project: selectedProject.name }) : t("workLog.totalHours")}
              </span>
              <span className="stat-card__value">{formatHoursFromMinutes(totals.minutes)}</span>
              {totals.withoutTimes > 0 && (
                <span className="card-meta">{t("workLog.withoutTimes", { count: totals.withoutTimes })}</span>
              )}
            </div>
            <div className="stat-card">
              <div className="stat-card__icon stat-card__icon--neutral">
                <Users size={20} aria-hidden="true" />
              </div>
              <span className="stat-card__label">{t("workLog.manHours")}</span>
              <span className="stat-card__value">{formatHoursFromMinutes(totals.manMinutes)}</span>
              <span className="card-meta">{t("workLog.manHoursHint")}</span>
            </div>
            <div className="stat-card">
              <div className="stat-card__icon stat-card__icon--alert">
                <ListChecks size={20} aria-hidden="true" />
              </div>
              <span className="stat-card__label">{t("workLog.activities")}</span>
              <span className="stat-card__value">{totals.activities}</span>
            </div>
          </div>

          {!projectId && totals.byProject.length > 1 && (
            <section>
              <h2 className="section-label">{t("workLog.byProjectTitle")}</h2>
              {/* Celular: tarjetas (la tabla no cabe). */}
              <ul className="card-list work-log-cards">
                {totals.byProject.map((entry) => (
                  <li key={entry.id}>
                    <button type="button" className="card work-log-project-card" onClick={() => setProjectId(entry.id)}>
                      <span className="card-title">{entry.name}</span>
                      <span className="card-meta">
                        {entry.client !== "—" ? `${entry.client} · ` : ""}
                        {t("workLog.activities")}: {entry.count}
                      </span>
                      <span className="work-log-card-hours">
                        {formatHoursFromMinutes(entry.minutes)} · {t("workLog.manHours")} {formatHoursFromMinutes(entry.manMinutes)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="report-table-wrapper work-log-table-wrapper">
                <table className="report-table">
                  <thead>
                    <tr>
                      <th>{t("workLog.columns.project")}</th>
                      <th>{t("workLog.columns.client")}</th>
                      <th>{t("workLog.activities")}</th>
                      <th>{t("workLog.columns.total")}</th>
                      <th>{t("workLog.manHours")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {totals.byProject.map((entry) => (
                      <tr key={entry.id} className="work-log-project-row" onClick={() => setProjectId(entry.id)}>
                        <td className="work-log-wrap">{entry.name}</td>
                        <td className="work-log-wrap">{entry.client}</td>
                        <td>{entry.count}</td>
                        <td>{formatHoursFromMinutes(entry.minutes)}</td>
                        <td>{formatHoursFromMinutes(entry.manMinutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {editingRow && (
            <section className="card work-log-edit" ref={editPanelRef}>
              <strong>
                {t("workLog.editTimes")}: {editingRow.workers[0] ? `${editingRow.workers[0].name} · ` : ""}
                {editingRow.title} · {editingRow.project.name}
              </strong>
              <label>
                {t("workLog.columns.start")}
                <input type="datetime-local" value={editStart} onChange={(event) => setEditStart(event.target.value)} />
              </label>
              {isFinishedActivityStatus(editingRow.status) && (
                <label>
                  {t("workLog.columns.end")}
                  <input type="datetime-local" value={editEnd} onChange={(event) => setEditEnd(event.target.value)} />
                </label>
              )}
              {editError && (
                <p className="form-error" role="alert">
                  {editError}
                </p>
              )}
              <div className="card-actions">
                <button type="button" disabled={isSaving} onClick={() => void saveEditing(editingRow)}>
                  {isSaving ? t("workLog.saving") : t("actions.save", { ns: "common" })}
                </button>
                <button type="button" onClick={() => setEditingId(null)}>
                  {t("actions.cancel", { ns: "common" })}
                </button>
              </div>
            </section>
          )}

          <section>
            <h2 className="section-label">{t("workLog.tableTitle")}</h2>
            {visible.length === 0 ? (
              <p>{rows.length === 0 ? t("workLog.empty") : t("workLog.noResults")}</p>
            ) : (
              <>
              <ul className="card-list work-log-cards">
                {visible.map((row) => (
                  <li key={row.id} className="card work-log-card">
                    <div className="card-header">
                      <span className="card-title">{row.workers.map((worker) => worker.name).join(" - ") || "—"}</span>
                      <span className="work-log-card-total">
                        {row.minutes === null ? (
                          <span className="status-badge">{translateStatus(t, "common", "activityStatus", row.status)}</span>
                        ) : (
                          formatHoursFromMinutes(row.minutes)
                        )}
                      </span>
                    </div>
                    <span className="work-log-card-hours">
                      {formatDay(row.day)} · {row.startedAt ? formatClockTime(row.startedAt) : "—"} →{" "}
                      {row.completedAt ? formatClockTime(row.completedAt) : "…"}
                    </span>
                    {row.pauses.length > 0 && (
                      <span className="card-meta">
                        {t("workLog.columns.pauses")}: {formatHoursFromMinutes(row.pausedMinutes)} (
                        {[...new Set(row.pauses.map((pause) => t(`pauseReason.${pause.reason}`, { ns: "activities" })))].join(", ")})
                      </span>
                    )}
                    <span className="card-meta">
                      <Link to={`/projects/${row.project.id}`}>{row.project.name}</Link>
                      {row.client ? ` · ${row.client.name}` : ""}
                    </span>
                    <span className="card-description">
                      {row.title}
                      {row.category ? ` · ${translateStatus(t, "activities", "category", row.category)}` : ""}
                    </span>
                    <button type="button" className="work-log-card-edit" onClick={() => startEditing(row)}>
                      <Pencil size={14} aria-hidden="true" />
                      {t("workLog.editTimes")}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="report-table-wrapper work-log-table-wrapper">
                <table className="report-table work-log-table">
                  <thead>
                    <tr>
                      <th>{t("workLog.columns.workers")}</th>
                      <th>{t("workLog.columns.date")}</th>
                      <th>{t("workLog.columns.project")}</th>
                      <th>{t("workLog.columns.client")}</th>
                      <th>{t("workLog.columns.start")}</th>
                      <th>{t("workLog.columns.end")}</th>
                      <th>{t("workLog.columns.pauses")}</th>
                      <th>{t("workLog.columns.total")}</th>
                      <th>{t("workLog.columns.zone")}</th>
                      <th>{t("workLog.columns.activity")}</th>
                      <th aria-label={t("workLog.editTimes")} />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => (
                        <tr key={row.id}>
                          <td className="work-log-wrap">{row.workers.map((worker) => worker.name).join(" - ") || "—"}</td>
                          <td>{formatDay(row.day)}</td>
                          <td className="work-log-wrap">
                            <Link to={`/projects/${row.project.id}`}>{row.project.name}</Link>
                          </td>
                          <td className="work-log-wrap">{row.client?.name ?? "—"}</td>
                          <td>{row.startedAt ? formatClockTime(row.startedAt) : "—"}</td>
                          <td>
                            {row.completedAt ? (
                              formatClockTime(row.completedAt)
                            ) : (
                              <span className="status-badge">{translateStatus(t, "common", "activityStatus", row.status)}</span>
                            )}
                          </td>
                          <td className="work-log-wrap">
                            {row.pauses.length === 0 ? (
                              "—"
                            ) : (
                              <>
                                {formatHoursFromMinutes(row.pausedMinutes)}
                                <span className="work-log-description">
                                  {[...new Set(row.pauses.map((pause) => t(`pauseReason.${pause.reason}`, { ns: "activities" })))].join(", ")}
                                </span>
                              </>
                            )}
                          </td>
                          <td className="work-log-total">{row.minutes === null ? "—" : formatHoursFromMinutes(row.minutes)}</td>
                          <td>{row.category ? translateStatus(t, "activities", "category", row.category) : "—"}</td>
                          <td className="work-log-wrap work-log-activity">
                            {row.title}
                            {row.description && <span className="work-log-description">{row.description}</span>}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="work-log-edit-button"
                              aria-label={t("workLog.editTimes")}
                              title={t("workLog.editTimes")}
                              onClick={() => startEditing(row)}
                            >
                              <Pencil size={16} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
