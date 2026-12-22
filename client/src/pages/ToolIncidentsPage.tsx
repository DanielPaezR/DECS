import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { ToolIncidentReportDialog } from "../components/ToolIncidentReportDialog";
import type { ReportableTool } from "../components/ToolIncidentReportDialog";
import { HistoryFilters } from "../components/HistoryFilters";
import { EMPTY_HISTORY_FILTER, arubaDayKey, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { canManageInventory } from "../types/auth";
import type { ToolAssignment, ToolIncidentReport } from "../types/inventory";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

type StatusFilter = "" | "PENDIENTE" | "RESUELTO";

export function ToolIncidentsPage() {
  const { t } = useTranslation(["toolIncidents", "common"]);
  const { user, permissions } = useAuth();

  const [reports, setReports] = useState<ToolIncidentReport[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("PENDIENTE");
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);
  const [history, setHistory] = useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);
  // Nuevo reporte: cualquier herramienta de la empresa que este en manos de alguien.
  const [reportTools, setReportTools] = useState<ReportableTool[] | null>(null);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [reportNotice, setReportNotice] = useState<string | null>(null);

  async function openReport() {
    setReportNotice(null);
    setIsReportOpen(true);
    if (reportTools) {
      return;
    }
    try {
      const response = await apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments", { params: { active: true } });
      setReportTools(
        response.data.assignments.map((assignment) => ({
          id: assignment.id,
          name: assignment.item.name,
          holder: assignment.user?.name ?? (assignment.vehicle ? assignment.vehicle.plate : undefined),
        })),
      );
    } catch (error) {
      setLoadError(translateApiError(t, error));
      setIsReportOpen(false);
    }
  }

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  async function loadReports() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ reports: ToolIncidentReport[] }>("/tool-incident-reports", {
        params: statusFilter ? { status: statusFilter } : undefined,
      });
      setReports(response.data.reports);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  function openResolve(reportId: string) {
    setResolvingId(reportId);
    setResolutionNote("");
    setResolveError(null);
  }

  async function handleResolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resolvingId) {
      return;
    }
    setResolveError(null);
    setIsResolving(true);
    try {
      await apiClient.patch(`/tool-incident-reports/${resolvingId}/resolve`, {
        resolutionNote: resolutionNote || undefined,
      });
      setResolvingId(null);
      await loadReports();
    } catch (error) {
      setResolveError(translateApiError(t, error));
    } finally {
      setIsResolving(false);
    }
  }

  if (!user) {
    return null;
  }

  // Cola de gestion: solo Mercaderista/Jefe (ver tool-incident-reports.routes.ts).
  if (!canManageInventory(user.role, permissions)) {
    return <Navigate to="/" replace />;
  }

  const shownReports = (reports ?? []).filter((report) =>
    matchesHistory(history, arubaDayKey(report.reportedAt), [
      report.toolAssignment.item.name,
      report.toolAssignment.user?.name,
      report.toolAssignment.vehicle?.assignedTo?.name,
      report.toolAssignment.vehicle?.plate,
      report.reportedBy.name,
      report.description,
    ]),
  );

  return (
    <div className="tool-incidents-page">
      <PageHeader title={t("title", { ns: "toolIncidents" })}>
        <button type="button" onClick={() => void openReport()}>
          {t("newReport", { ns: "toolIncidents" })}
        </button>
      </PageHeader>
      {reportNotice && <p className="card-description">{reportNotice}</p>}
      {isReportOpen && reportTools && (
        <ToolIncidentReportDialog
          tools={reportTools}
          defaultType="DANIO"
          onCancel={() => setIsReportOpen(false)}
          onDone={() => {
            setIsReportOpen(false);
            setReportNotice(t("reportCreated", { ns: "toolIncidents" }));
            void loadReports();
          }}
        />
      )}

      <label className="status-filter">
        {t("statusFilterLabel", { ns: "toolIncidents" })}
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
          <option value="">{t("statusFilterAll", { ns: "toolIncidents" })}</option>
          <option value="PENDIENTE">{t("statusPending", { ns: "toolIncidents" })}</option>
          <option value="RESUELTO">{t("statusResolved", { ns: "toolIncidents" })}</option>
        </select>
      </label>
      <HistoryFilters
        value={history}
        onChange={setHistory}
        placeholder={t("searchPlaceholder", { ns: "toolIncidents" })}
        dates={(reports ?? []).map((report) => arubaDayKey(report.reportedAt))}
      />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading &&
        !loadError &&
        reports &&
        (shownReports.length === 0 ? (
          <p>{t("empty", { ns: "toolIncidents" })}</p>
        ) : (
          <ul className="card-list">
            {shownReports.map((report) => (
              <li key={report.id} className="card">
                <div className="card-header">
                  <span className="card-title">{report.toolAssignment.item.name}</span>
                  <span className="status-badge status-badge--warning">
                    {translateStatus(t, "toolIncidents", "incidentType", report.type)}
                  </span>
                </div>
                <span className="card-meta">
                  {t("workerLabel", { ns: "toolIncidents" })}: {report.toolAssignment.user?.name ??
                    (report.toolAssignment.vehicle
                      ? `${report.toolAssignment.vehicle.assignedTo?.name ?? "—"} (${report.toolAssignment.vehicle.plate})`
                      : report.reportedBy.name)}
                </span>
                <span className="card-meta">
                  {t("reportedByLabel", { ns: "toolIncidents" })}: {report.reportedBy.name}
                </span>
                <span className="card-meta">{formatDateTime(report.reportedAt)}</span>
                <p className="card-description">{report.description}</p>
                {report.photoUrl && (
                  <MediaThumb
                    url={report.photoUrl}
                    alt={report.toolAssignment.item.name}
                    className="tool-incident-photo"
                    onClick={() => setLightboxMedia({ url: report.photoUrl as string, alt: report.toolAssignment.item.name })}
                  />
                )}

                {report.resolvedAt ? (
                  <p className="card-description">
                    {t("resolvedLabel", { ns: "toolIncidents" })}: {formatDateTime(report.resolvedAt)}
                    {report.resolutionNote ? ` — ${report.resolutionNote}` : ""}
                  </p>
                ) : (
                  <div className="card-actions">
                    <button type="button" onClick={() => openResolve(report.id)}>
                      {t("resolveButton", { ns: "toolIncidents" })}
                    </button>
                  </div>
                )}

                {resolvingId === report.id && (
                  <form className="inline-form" onSubmit={(event) => void handleResolve(event)}>
                    <h2>{t("resolveFormTitle", { ns: "toolIncidents" })}</h2>
                    <label>
                      {t("resolutionNoteLabel", { ns: "toolIncidents" })}
                      <textarea value={resolutionNote} onChange={(event) => setResolutionNote(event.target.value)} />
                    </label>
                    {resolveError && (
                      <p className="form-error" role="alert">
                        {resolveError}
                      </p>
                    )}
                    <div className="form-actions">
                      <button type="submit" disabled={isResolving}>
                        {isResolving
                          ? t("resolveSubmitting", { ns: "toolIncidents" })
                          : t("resolveSubmit", { ns: "toolIncidents" })}
                      </button>
                      <button type="button" onClick={() => setResolvingId(null)}>
                        {t("actions.cancel", { ns: "common" })}
                      </button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ))}
      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
