import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { translateStatus } from "../i18n/statusLabel";
import { MediaLightbox } from "./MediaLightbox";
import type { LightboxMedia } from "./MediaLightbox";
import { MediaThumb } from "./MediaThumb";
import { Download } from "lucide-react";
import { downloadUrl } from "../utils/mediaDownload";
import type { EvidenceWithActivity } from "../types/evidence";

/** Fecha y hora (Aruba) en que se subio o reviso la evidencia. */
function formatWhen(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language, {
    timeZone: "America/Aruba",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

interface EvidenceReviewItemProps {
  evidence: EvidenceWithActivity;
  onReviewed: (evidence: EvidenceWithActivity) => void;
}

/** Una evidencia dentro de una tarjeta de actividad agrupada (ver
 * EvidenceReviewGroup) — miniatura + estado + acciones de aprobar/rechazar. */
export function EvidenceReviewItem({ evidence, onReviewed }: EvidenceReviewItemProps) {
  const { t, i18n } = useTranslation(["evidences", "common"]);

  const [isApproving, setIsApproving] = useState(false);
  const [isRejectFormOpen, setIsRejectFormOpen] = useState(false);
  const [rejectComment, setRejectComment] = useState("");
  const [isRejecting, setIsRejecting] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  async function handleApprove() {
    setReviewError(null);
    setIsApproving(true);
    try {
      const response = await apiClient.patch<{ evidence: EvidenceWithActivity }>(
        `/evidences/${evidence.id}/review`,
        { status: "APROBADA" },
      );
      onReviewed(response.data.evidence);
    } catch (error) {
      setReviewError(translateApiError(t, error));
    } finally {
      setIsApproving(false);
    }
  }

  async function handleReject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReviewError(null);
    setIsRejecting(true);
    try {
      const response = await apiClient.patch<{ evidence: EvidenceWithActivity }>(
        `/evidences/${evidence.id}/review`,
        { status: "RECHAZADA", reviewComment: rejectComment || undefined },
      );
      setRejectComment("");
      setIsRejectFormOpen(false);
      onReviewed(response.data.evidence);
    } catch (error) {
      setReviewError(translateApiError(t, error));
    } finally {
      setIsRejecting(false);
    }
  }

  return (
    <div className="evidence-review-item">
      {evidence.mediaDeletedAt ? (
        <div className="evidence-media-deleted">{t("mediaDeleted", { ns: "evidences" })}</div>
      ) : (
        <MediaThumb
          url={evidence.imageUrl}
          mediaType={evidence.mediaType}
          alt={evidence.description ?? ""}
          onClick={() =>
            setLightboxMedia({ url: evidence.imageUrl, mediaType: evidence.mediaType, alt: evidence.description ?? "" })
          }
        />
      )}
      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />

      <div className="evidence-review-item-content">
        <div className="card-header">
          <span className="status-badge">{translateStatus(t, "common", "evidenceStatus", evidence.status)}</span>
          <span className="card-meta">
            {t("uploadedBy", { ns: "evidences" })}: {evidence.uploadedBy.name}
          </span>
        </div>
        <span className="card-meta evidence-sent-at">
          {t("sentAt", { ns: "evidences", when: formatWhen(evidence.createdAt, i18n.language) })}
        </span>

        {evidence.description && <p className="card-description">{evidence.description}</p>}

        {evidence.status === "PENDIENTE" ? (
          <>
            <div className="form-actions">
              <button type="button" className="button-primary" onClick={() => void handleApprove()} disabled={isApproving}>
                {t("approveButton", { ns: "evidences" })}
              </button>
              <button type="button" onClick={() => setIsRejectFormOpen((open) => !open)}>
                {t("rejectButton", { ns: "evidences" })}
              </button>
            </div>

            {reviewError && (
              <p className="form-error" role="alert">
                {reviewError}
              </p>
            )}

            {isRejectFormOpen && (
              <form className="inline-form" onSubmit={(event) => void handleReject(event)}>
                <h2>{t("rejectFormTitle", { ns: "evidences" })}</h2>
                <label>
                  {t("rejectCommentLabel", { ns: "evidences" })}
                  <textarea
                    value={rejectComment}
                    onChange={(event) => setRejectComment(event.target.value)}
                    maxLength={500}
                  />
                </label>
                <div className="form-actions">
                  <button type="submit" disabled={isRejecting}>
                    {t("confirmReject", { ns: "evidences" })}
                  </button>
                  <button type="button" onClick={() => setIsRejectFormOpen(false)}>
                    {t("actions.cancel", { ns: "common" })}
                  </button>
                </div>
              </form>
            )}
          </>
        ) : (
          <>
            <span className="card-meta">
              {t("reviewedBy", { ns: "evidences" })}: {evidence.reviewedBy?.name ?? "—"}
              {evidence.reviewedAt ? ` · ${formatWhen(evidence.reviewedAt, i18n.language)}` : ""}
              {evidence.reviewComment ? ` · ${evidence.reviewComment}` : ""}
            </span>
            {evidence.status === "APROBADA" && !evidence.mediaDeletedAt && evidence.imageUrl && (
              <div className="card-actions">
                <a href={downloadUrl(evidence.imageUrl)} download rel="noopener">
                  <Download size={14} aria-hidden="true" /> {t("download", { ns: "evidences" })}
                </a>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
