import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, FileSpreadsheet, Pencil } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { TimesheetDayDialog } from "../components/TimesheetDayDialog";
import { useAuth } from "../context/AuthContext";
import { monthShort, weekdayShort } from "../i18n/calendarLabels";
import { isTopManagerRole } from "../types/auth";
import type { User } from "../types/auth";
import type { DaySummary, UserDaySummary } from "../types/timeEntry";
import { addDays, dayKey, getWeekDays } from "../utils/calendarDays";
import { formatHoursFromMinutes } from "../utils/formatHours";
import { shortPersonName } from "../utils/personName";

interface Row {
  userId: string;
  name: string;
  bucket: UserDaySummary | null;
}

interface SelectedCell {
  userId: string;
  name: string;
  date: string;
}

/** Hoja de horas semanal (estilo Jibble): un trabajador por fila, un dia por
 * columna, con el total de horas; tocar una celda abre el detalle del dia
 * para corregir o agregar marcaciones. Solo Administrador/Gerente. */
export function HoursTimesheetsPage() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();
  const navigate = useNavigate();

  const [refDate, setRefDate] = useState(() => new Date());
  const [workerId, setWorkerId] = useState("");
  const [onlyOvertime, setOnlyOvertime] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(false);

  const [buckets, setBuckets] = useState<UserDaySummary[] | null>(null);
  const [workers, setWorkers] = useState<User[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedCell | null>(null);

  const weekDays = getWeekDays(refDate);
  const weekKeys = weekDays.map(dayKey);
  const fromKey = weekKeys[0];
  const toKey = weekKeys[6];

  const load = useCallback(async () => {
    setError(null);
    try {
      // Aruba esta fija en UTC-4: su medianoche es 04:00Z (ver arubaDayRangeUtc en el servidor).
      const from = `${fromKey}T04:00:00.000Z`;
      const to = `${dayKey(addDays(new Date(`${toKey}T12:00:00`), 1))}T04:00:00.000Z`;
      const response = await apiClient.get<{ summary: UserDaySummary[] }>("/time-entries/summary", {
        params: { from, to },
      });
      setBuckets(response.data.summary);
    } catch (loadError) {
      setBuckets(null);
      setError(translateApiError(t, loadError));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromKey, toKey]);

  useEffect(() => {
    void load();
  }, [load]);

  // Con alguien trabajando ahora mismo, el recuento en vivo se actualiza cada minuto.
  const hasLive = (buckets ?? []).some((bucket) => bucket.byDay.some((day) => (day.liveMinutes ?? 0) > 0));
  useEffect(() => {
    if (!hasLive) {
      return undefined;
    }
    const interval = setInterval(() => void load(), 60_000);
    return () => clearInterval(interval);
  }, [hasLive, load]);

  useEffect(() => {
    apiClient
      .get<{ users: User[] }>("/auth/users")
      .then((response) => setWorkers(response.data.users.filter((u) => u.role === "TRABAJADOR_CAMPO" && u.isActive)))
      .catch(() => setWorkers([]));
  }, []);

  if (!user) {
    return null;
  }

  if (!isTopManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  // Filas: quienes marcaron esta semana + trabajadores activos sin marcaciones (fila vacia).
  const byUserId = new Map((buckets ?? []).map((bucket) => [bucket.user.id, bucket]));
  const allRows: Row[] = [
    ...(buckets ?? []).map((bucket) => ({ userId: bucket.user.id, name: bucket.user.name, bucket })),
    ...workers
      .filter((worker) => !byUserId.has(worker.id))
      .map((worker) => ({ userId: worker.id, name: worker.name, bucket: null })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  const rows = allRows.filter((row) => {
    if (workerId && row.userId !== workerId) {
      return false;
    }
    if (onlyOvertime && !(row.bucket && row.bucket.overtimeMinutes > 0)) {
      return false;
    }
    if (onlyOpen && !row.bucket?.byDay.some((day) => day.hasOpenEntry)) {
      return false;
    }
    return true;
  });

  function dayOf(row: Row, key: string): DaySummary | undefined {
    return row.bucket?.byDay.find((day) => day.date === key);
  }

  // Lo cerrado mas lo que lleva la jornada abierta de hoy (en vivo).
  const dayMinutes = (day: DaySummary | undefined) => (day ? day.totalMinutes + (day.liveMinutes ?? 0) : 0);
  const dayOvertime = (day: DaySummary | undefined) => (day ? day.overtimeMinutes + (day.liveOvertimeMinutes ?? 0) : 0);
  const rowLive = (row: Row) => row.bucket?.byDay.reduce((sum, day) => sum + (day.liveMinutes ?? 0), 0) ?? 0;
  const rowLiveOvertime = (row: Row) => row.bucket?.byDay.reduce((sum, day) => sum + (day.liveOvertimeMinutes ?? 0), 0) ?? 0;
  const dayTotals = weekKeys.map((key) => rows.reduce((sum, row) => sum + dayMinutes(dayOf(row, key)), 0));
  const grandTotal = rows.reduce((sum, row) => sum + (row.bucket?.totalMinutes ?? 0) + rowLive(row), 0);

  const selectedRow = selected ? allRows.find((row) => row.userId === selected.userId) : null;
  const selectedEntries = selected && selectedRow ? (dayOf(selectedRow, selected.date)?.entries ?? []) : [];

  const rangeLabel = `${t("calendar.dayMonthShort", { ns: "common", day: weekDays[0].getDate(), month: monthShort(t, weekDays[0]) })} – ${t("calendar.dayMonthShort", { ns: "common", day: weekDays[6].getDate(), month: monthShort(t, weekDays[6]) })}, ${weekDays[6].getFullYear()}`;

  function goToExport() {
    const params = new URLSearchParams({ from: fromKey, to: toKey });
    if (workerId) {
      params.set("userId", workerId);
    }
    navigate(`/hours/export?${params.toString()}`);
  }

  return (
    <div className="hours-timesheets-page">
      <PageHeader title={t("timesheets.title", { ns: "hours" })}>
        <button type="button" onClick={goToExport}>
          <FileSpreadsheet size={16} aria-hidden="true" /> {t("timesheets.export", { ns: "hours" })}
        </button>
      </PageHeader>

      <div className="agenda-controls">
        <div className="agenda-nav">
          <button type="button" onClick={() => setRefDate((d) => addDays(d, -7))} aria-label={t("timesheets.prevWeek", { ns: "hours" })}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setRefDate(new Date())}>
            {t("timesheets.thisWeek", { ns: "hours" })}
          </button>
          <button type="button" onClick={() => setRefDate((d) => addDays(d, 7))} aria-label={t("timesheets.nextWeek", { ns: "hours" })}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        <span className="agenda-range-label">{rangeLabel}</span>
      </div>

      <div className="timesheet-filters">
        <label className="status-filter">
          {t("timesheets.workerFilter", { ns: "hours" })}
          <select value={workerId} onChange={(event) => setWorkerId(event.target.value)}>
            <option value="">{t("timesheets.allWorkers", { ns: "hours" })}</option>
            {allRows.map((row) => (
              <option key={row.userId} value={row.userId}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <label className="feature-toggle">
          <input type="checkbox" checked={onlyOvertime} onChange={(event) => setOnlyOvertime(event.target.checked)} />
          {t("timesheets.onlyOvertime", { ns: "hours" })}
        </label>
        <label className="feature-toggle">
          <input type="checkbox" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} />
          {t("timesheets.onlyOpen", { ns: "hours" })}
        </label>
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!error && buckets === null && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {buckets && rows.length === 0 && <p>{t("timesheets.empty", { ns: "hours" })}</p>}

      {buckets && rows.length > 0 && (
        <div className="report-table-wrapper">
          <table className="report-table timesheet-table">
            <thead>
              <tr>
                <th>{t("timesheets.worker", { ns: "hours" })}</th>
                {weekDays.map((day) => (
                  <th key={dayKey(day)} className="notranslate" translate="no">
                    {weekdayShort(t, day)} {day.getDate()}
                  </th>
                ))}
                <th>{t("timesheets.total", { ns: "hours" })}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.userId}>
                  <td>
                    <strong title={row.name}>{shortPersonName(row.name)}</strong>
                  </td>
                  {weekKeys.map((key) => {
                    const day = dayOf(row, key);
                    const hasEdits = day?.entries.some((entry) => entry.editedById) ?? false;
                    return (
                      <td key={key}>
                        <button
                          type="button"
                          className={day ? "timesheet-cell" : "timesheet-cell timesheet-cell--empty"}
                          onClick={() => setSelected({ userId: row.userId, name: row.name, date: key })}
                        >
                          {day ? formatHoursFromMinutes(dayMinutes(day)) : "—"}
                          {day && dayOvertime(day) > 0 && (
                            <span className="timesheet-cell__extra">
                              {t("timesheets.extraShort", { ns: "hours", hours: formatHoursFromMinutes(dayOvertime(day)) })}
                            </span>
                          )}
                          {day?.hasOpenEntry &&
                            ((day.liveMinutes ?? 0) > 0 ? (
                              <span className="status-badge status-badge--success">{t("timesheets.live", { ns: "hours" })}</span>
                            ) : (
                              <span className="status-badge status-badge--warning">{t("timesheets.open", { ns: "hours" })}</span>
                            ))}
                          {hasEdits && <Pencil size={12} aria-label={t("timesheets.edited", { ns: "hours" })} />}
                        </button>
                      </td>
                    );
                  })}
                  <td>
                    <strong>{formatHoursFromMinutes((row.bucket?.totalMinutes ?? 0) + rowLive(row))}</strong>
                    {row.bucket && row.bucket.overtimeMinutes + rowLiveOvertime(row) > 0 && (
                      <span className="timesheet-cell__extra">
                        {t("timesheets.extraShort", {
                          ns: "hours",
                          hours: formatHoursFromMinutes(row.bucket.overtimeMinutes + rowLiveOvertime(row)),
                        })}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>
                  <strong>{t("timesheets.total", { ns: "hours" })}</strong>
                </td>
                {dayTotals.map((minutes, index) => (
                  <td key={weekKeys[index]}>{formatHoursFromMinutes(minutes)}</td>
                ))}
                <td>
                  <strong>{formatHoursFromMinutes(grandTotal)}</strong>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {selected && (
        <TimesheetDayDialog
          userId={selected.userId}
          userName={selected.name}
          date={selected.date}
          entries={selectedEntries}
          onClose={() => setSelected(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}
