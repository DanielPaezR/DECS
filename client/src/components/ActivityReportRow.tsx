import { useState } from "react";
import { useTranslation } from "react-i18next";
import { translateStatus } from "../i18n/statusLabel";
import type { ActivityReportItem } from "../types/activityReport";
import type { ActivityStatus } from "../types/activity";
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

interface ActivityReportRowProps {
  activity: ActivityReportItem;
}

/** Una fila de tabla expandible del reporte de actividades — columnas
 * pensadas para verse como el Excel que ya manejaban (proyecto, trabajador,
 * estado, descripcion, fecha); al expandir se ve el detalle completo: quien
 * la completo/omitio si aplica, y cada evidencia con su estado (miniatura +
 * MediaLightbox). Solo lectura: este reporte no aprueba/rechaza, eso sigue
 * viviendo en la cola de revision de evidencias. */
export function ActivityReportRow({ activity }: ActivityReportRowProps) {
  const { t } = useTranslation(["reports", "activities", "evidences", "common"]);
  const [isOpen, setIsOpen] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  function openLightbox(evidence: Evidence) {
    setLightboxMedia({ url: evidence.imageUrl, mediaType: evidence.mediaType, alt: evidence.description ?? "" });
  }

  const assignedNames =
    activity.assignments.length === 0
      ? t("unassigned", { ns: "activities" })
      : activity.assignments.map((assignment) => assignment.user.name).join(", ");

  return (
    <>
      <tr
        className="report-activity-toggle-row"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
      >
        <td>{activity.title}</td>
        <td>{activity.project?.name ?? ""}</td>
        <td>{assignedNames}</td>
        <td>
          <span className={activityStatusBadgeClassName(activity.status)}>
            {translateStatus(t, "common", "activityStatus", activity.status)}
          </span>
        </td>
        <td className="report-table-cell--wrap">{activity.description || "—"}</td>
        <td>{activity.scheduledDate ? formatDate(activity.scheduledDate) : "—"}</td>
        <td className="report-activity-chevron-cell">{isOpen ? "▾" : "▸"}</td>
      </tr>

      {isOpen && (
        <tr className="report-activity-detail-row">
          <td colSpan={7}>
            <div className="report-activity-detail">
              {activity.category && (
                <p className="card-meta">
                  {t("categoryFilterLabel", { ns: "activities" })}: {translateStatus(t, "activities", "category", activity.category)}
                </p>
              )}
              <p className="card-meta">
                {t("activitiesReport.evidenceSummary", {
                  ns: "reports",
                  approved: activity.evidenceSummary.approved,
                  rejected: activity.evidenceSummary.rejected,
                  pending: activity.evidenceSummary.pending,
                })}
              </p>

              {activity.status === "COMPLETADA" && activity.completedAt && (
                <p className="card-meta">
                  {t("activitiesReport.completedOn", { ns: "reports", date: formatDate(activity.completedAt) })}
                </p>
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
                      {evidence.mediaDeletedAt ? (
                        <div className="evidence-media-deleted">{t("evidences:mediaDeleted")}</div>
                      ) : (
                        <MediaThumb
                          url={evidence.imageUrl}
                          mediaType={evidence.mediaType}
                          alt={evidence.description ?? ""}
                          onClick={() => openLightbox(evidence)}
                        />
                      )}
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
          </td>
        </tr>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </>
  );
}
