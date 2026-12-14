import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { isManagerRole } from "../types/auth";
import type { User } from "../types/auth";
import type { TimeEntry, UserDaySummary } from "../types/timeEntry";
import { formatHoursFromMinutes } from "../utils/formatHours";
import { shortPersonName } from "../utils/personName";

type RowStatus = "working" | "onBreak" | "finished" | "absent";

interface TeamRow {
  userId: string;
  name: string;
  status: RowStatus;
  entryAt: string | null;
  entryPhotoUrl: string | null;
  lunchStartAt: string | null;
  lunchEndAt: string | null;
  exitAt: string | null;
  totalMinutes: number;
}

function todayInputValue(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "America/Aruba" }) : "—";
}

function buildRow(bucket: UserDaySummary): TeamRow {
  const entries: TimeEntry[] = [...bucket.entries].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
  const first = (type: TimeEntry["type"]) => entries.find((entry) => entry.type === type) ?? null;
  const last = (type: TimeEntry["type"]) => [...entries].reverse().find((entry) => entry.type === type) ?? null;
  const entry = first("ENTRADA");

  let status: RowStatus = "finished";
  if (bucket.hasOpenLunch) {
    status = "onBreak";
  } else if (bucket.hasOpenEntry) {
    status = "working";
  }

  return {
    userId: bucket.user.id,
    name: bucket.user.name,
    status,
    entryAt: entry?.timestamp ?? null,
    entryPhotoUrl: entry?.photoUrl ?? null,
    lunchStartAt: first("ALMUERZO_INICIO")?.timestamp ?? null,
    lunchEndAt: last("ALMUERZO_FIN")?.timestamp ?? null,
    exitAt: last("SALIDA")?.timestamp ?? null,
    totalMinutes: bucket.totalMinutes,
  };
}

/** Quien marco hoy (o en la fecha elegida), a que hora, con la foto de
 * entrada -- para Administrador/Gerente/Supervisor. Los trabajadores activos
 * que todavia no marcaron aparecen al final como "Sin marcar". */
export function HoursTeamPage() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();

  const [date, setDate] = useState(todayInputValue);
  const [rows, setRows] = useState<TeamRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [summaryRes, usersRes] = await Promise.all([
        apiClient.get<{ summary: UserDaySummary[] }>("/time-entries/summary", { params: { date } }),
        // Solo para listar a quienes todavia no marcaron -- si falla, la tabla
        // igual muestra a quienes si marcaron.
        apiClient.get<{ users: User[] }>("/auth/users").catch(() => null),
      ]);
      const punched = summaryRes.data.summary.map(buildRow);
      const punchedIds = new Set(punched.map((row) => row.userId));
      const absent: TeamRow[] = (usersRes?.data.users ?? [])
        .filter((worker) => worker.role === "TRABAJADOR_CAMPO" && worker.isActive && !punchedIds.has(worker.id))
        .map((worker) => ({
          userId: worker.id,
          name: worker.name,
          status: "absent" as const,
          entryAt: null,
          entryPhotoUrl: null,
          lunchStartAt: null,
          lunchEndAt: null,
          exitAt: null,
          totalMinutes: 0,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      setRows([...punched, ...absent]);
    } catch (loadError) {
      setRows(null);
      setError(translateApiError(t, loadError));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!user) {
    return null;
  }

  if (!isManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="hours-team-page">
      <PageHeader title={t("team.title", { ns: "hours" })}>
        <button type="button" onClick={() => void load()} aria-label={t("team.refresh", { ns: "hours" })}>
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </PageHeader>

      <label className="status-filter">
        {t("team.dateLabel", { ns: "hours" })}
        <input type="date" value={date} max={todayInputValue()} onChange={(event) => setDate(event.target.value)} />
      </label>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!error && rows === null && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {rows && rows.length === 0 && <p>{t("team.empty", { ns: "hours" })}</p>}

      {rows && rows.length > 0 && (
        <div className="report-table-wrapper">
          <table className="report-table">
            <thead>
              <tr>
                <th>{t("team.worker", { ns: "hours" })}</th>
                <th>{t("team.in", { ns: "hours" })}</th>
                <th>{t("team.lunch", { ns: "hours" })}</th>
                <th>{t("team.out", { ns: "hours" })}</th>
                <th>{t("team.total", { ns: "hours" })}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.userId}>
                  <td>
                    <div className="hours-team-worker">
                      {row.entryPhotoUrl && (
                        <MediaThumb
                          url={row.entryPhotoUrl}
                          alt={t("team.photoAlt", { ns: "hours", name: row.name })}
                          className="hours-team-photo"
                          onClick={() =>
                            setLightboxMedia({
                              url: row.entryPhotoUrl as string,
                              alt: t("team.photoAlt", { ns: "hours", name: row.name }),
                            })
                          }
                        />
                      )}
                      <div>
                        <strong title={row.name}>{shortPersonName(row.name)}</strong>
                        <br />
                        <span
                          className={
                            row.status === "working"
                              ? "status-badge status-badge--success"
                              : row.status === "onBreak"
                                ? "status-badge status-badge--warning"
                                : row.status === "absent"
                                  ? "status-badge status-badge--danger"
                                  : "status-badge status-badge--muted"
                          }
                        >
                          {t(`team.status.${row.status}`, { ns: "hours" })}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>{formatTime(row.entryAt)}</td>
                  <td>
                    {row.lunchStartAt ? `${formatTime(row.lunchStartAt)} – ${formatTime(row.lunchEndAt)}` : "—"}
                  </td>
                  <td>{formatTime(row.exitAt)}</td>
                  <td>{row.status === "absent" ? "—" : formatHoursFromMinutes(row.totalMinutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
