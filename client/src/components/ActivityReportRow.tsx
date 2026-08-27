import { useState } from "react";
import { useTranslation } from "react-i18next";
import { translateStatus } from "../i18n/statusLabel";
import type { ActivityReportItem } from "../types/activityReport";
import type { Activity, ActivityStatus } from "../types/activity";
import type { Evidence, EvidenceStatus } from "../types/evidence";
import { MediaLightbox } from "./MediaLightbox";
import type { LightboxMedia } from "./MediaLightbox";
import { MediaThumb } from "./MediaThumb";

function activityStatusBadgeClassName(status: ActivityStatus): string {
  // Mismo criterio que ProjectDetailPage/MyActivityCard/AgendaActivityCard:
  // OMITIDA reusa el tono de atencion para no confundirse con CANCELADA.
  return status === "OMITIDA" ? "status-badge status-badge--warning" : "status-badge";
}

function evidenceStatusBadgeClassName(status: EvidenceStatus): string {
  if (status === "APROBADA") {
    return "status-badge status-badge--success";
  }
  if (status === "RECHAZADA") {
    return "status-badge status-badge--warning";
  }
  return "status-badge";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function assignedToLabel(t: (key: string, options?: Record<string, unknown>) => string, activity: Activity): string {
  if (activity.assignments.length === 0) {
    return t("unassigned", { ns: "activities" });
  }
  return `${t("assignedTo", { ns: "activities" })}: ${activity.assignments.map((assignment) => assignment.user.name).join(", ")}`;
}

interface ActivityReportRowProps {
  activity: ActivityReportItem;
}

/** Una fila expandible del reporte de actividades: resumen colapsado
 * (estado, zona, proyecto, asignados, resumen de evidencias) y, al abrirla,
 * el detalle completo — descripcion, quien la completo/omitio si aplica, y
 * cada evidencia con su estado (miniatura + MediaLightbox para verla). Solo
 * lectura: este reporte no aprueba/rechaza, eso sigue viviendo en la cola
 * de revision de evidencias. */
export function ActivityReportRow({ activity }: ActivityReportRowProps) {
  const { t } = useTranslation(["reports", "activities", "evidences", "common"]);
  const [isOpen, setIsOpen] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  function openLightbox(evidence: Evidence) {
    setLightboxMedia({ url: evidence.imageUrl, mediaType: evidence.mediaType, alt: evidence.description ?? "" });
  }

  return (
    <li className="card">
      <button
        type="button"
        className="report-activity-toggle"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
      >
        <div className="card-header">
          <span className="card-title">{activity.title}</span>
          <span className="card-header-badges">
            <span className={activityStatusBadgeClassName(activity.status)}>
              {translateStatus(t, "common", "activityStatus", activity.status)}
            </span>
            {activity.category && (
              <span className="status-badge status-badge--muted">
                {translateStatus(t, "activities", "category", activity.category)}
              </span>
            )}
          </span>
        </div>
        {activity.project && <span className="card-meta">{activity.project.name}</span>}
        <span className="card-meta">{assignedToLabel(t, activity)}</span>
        {activity.scheduledDate && (
          <span className="card-meta">
            {t("scheduledDateMeta", { ns: "activities", date: formatDate(activity.scheduledDate) })}
          </span>
        )}
        <span className="card-meta">
          {t("activitiesReport.evidenceSummary", {
            ns: "reports",
            approved: activity.evidenceSummary.approved,
            rejected: activity.evidenceSummary.rejected,
            pending: activity.evidenceSummary.pending,
          })}
        </span>
        <span className="report-activity-chevron">{isOpen ? "▾" : "▸"}</span>
      </button>

      {isOpen && (
        <div className="report-activity-detail">
          {activity.description && <p className="card-description">{activity.description}</p>}

          {activity.status === "COMPLETADA" && activity.completedAt && (
            <p className="card-meta">{t("activitiesReport.completedOn", { ns: "reports", date: formatDate(activity.completedAt) })}</p>
          )}
          {activity.status === "OMITIDA" && activity.skipReason && (
            <p className="card-description">
              {t("skipReasonLabel", { ns: "activities" })}
              {activity.skippedBy ? ` (${activity.skippedBy.name})` : ""}: {activity.skipReason}
            </p>
          )}

          {activity.evidences.length === 0 ? (
            <p>{t("activitiesReport.noEvidences", { ns: "reports" })}</p>
          ) : (
            <div className="evidence-review-list">
              {activity.evidences.map((evidence) => (
                <div key={evidence.id} className="evidence-review-item">
                  <MediaThumb
                    url={evidence.imageUrl}
                    mediaType={evidence.mediaType}
                    alt={evidence.description ?? ""}
                    onClick={() => openLightbox(evidence)}
                  />
                  <div className="evidence-review-item-content">
                    <div className="card-header">
                      <span className={evidenceStatusBadgeClassName(evidence.status)}>
                        {translateStatus(t, "common", "evidenceStatus", evidence.status)}
                      </span>
                      <span className="card-meta">
                        {t("uploadedBy", { ns: "evidences" })}: {evidence.uploadedBy.name}
                      </span>
                    </div>
                    {evidence.description && <p className="card-description">{evidence.description}</p>}
                    {evidence.reviewedBy && (
                      <span className="card-meta">
                        {t("reviewedBy", { ns: "evidences" })}: {evidence.reviewedBy.name}
                        {evidence.reviewComment ? ` · ${evidence.reviewComment}` : ""}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </li>
  );
}
