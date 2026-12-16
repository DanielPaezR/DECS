import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Trash2 } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { downloadAll } from "../utils/mediaDownload";
import { ConfirmDialog } from "./ConfirmDialog";
import { EvidenceReviewItem } from "./EvidenceReviewItem";
import type { EvidenceWithActivity } from "../types/evidence";

interface EvidenceReviewGroupProps {
  activity: EvidenceWithActivity["activity"];
  evidences: EvidenceWithActivity[];
  onReviewed: (evidence: EvidenceWithActivity) => void;
  /** Dentro de la carpeta del proyecto no se repite su nombre. */
  hideProject?: boolean;
}

/** Una tarjeta por actividad, con todas sus evidencias agrupadas debajo — asi
 * el supervisor entiende de un vistazo que trabajo esta revisando, en vez de
 * una lista plana mezclando actividades distintas. Con el trabajo aprobado:
 * descargar todas y luego liberar espacio (borra los archivos de la app y
 * deja el registro de la entrega). */
export function EvidenceReviewGroup({ activity, evidences, onReviewed, hideProject = false }: EvidenceReviewGroupProps) {
  const { t } = useTranslation(["evidences", "common"]);
  const [isDownloading, setIsDownloading] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [isPurging, setIsPurging] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const pendingCount = evidences.filter((evidence) => evidence.status === "PENDIENTE").length;
  const approvedWithMedia = evidences.filter(
    (evidence) => evidence.status === "APROBADA" && !evidence.mediaDeletedAt && evidence.imageUrl,
  );

  async function handleDownloadAll() {
    setIsDownloading(true);
    try {
      await downloadAll(approvedWithMedia.map((evidence) => evidence.imageUrl));
    } finally {
      setIsDownloading(false);
    }
  }

  async function handlePurge() {
    setPurgeError(null);
    setIsPurging(true);
    try {
      await apiClient.post("/evidences/purge-media", { evidenceIds: approvedWithMedia.map((evidence) => evidence.id) });
      const now = new Date().toISOString();
      for (const evidence of approvedWithMedia) {
        onReviewed({ ...evidence, imageUrl: "", mediaDeletedAt: now });
      }
      setConfirmPurge(false);
    } catch (error) {
      setPurgeError(translateApiError(t, error));
    } finally {
      setIsPurging(false);
    }
  }

  return (
    <li className="card">
      <div className="card-header">
        <span className="card-title">{activity.title}</span>
        {pendingCount > 0 && (
          <span className="status-badge">{t("pendingCount", { ns: "evidences", count: pendingCount })}</span>
        )}
      </div>
      {!hideProject && <span className="card-meta">{activity.project.name}</span>}

      <div className="evidence-review-list">
        {evidences.map((evidence) => (
          <EvidenceReviewItem key={evidence.id} evidence={evidence} onReviewed={onReviewed} />
        ))}
      </div>

      {approvedWithMedia.length > 0 && (
        <div className="card-actions evidence-group-actions">
          <button type="button" onClick={() => void handleDownloadAll()} disabled={isDownloading}>
            <Download size={14} aria-hidden="true" /> {t("downloadAll", { ns: "evidences", count: approvedWithMedia.length })}
          </button>
          <button type="button" className="danger-button" onClick={() => setConfirmPurge(true)}>
            <Trash2 size={14} aria-hidden="true" /> {t("purge", { ns: "evidences" })}
          </button>
        </div>
      )}

      {confirmPurge && (
        <ConfirmDialog
          title={t("purgeTitle", { ns: "evidences" })}
          message={t("purgeMessage", { ns: "evidences", count: approvedWithMedia.length })}
          confirmLabel={t("purge", { ns: "evidences" })}
          isConfirming={isPurging}
          error={purgeError}
          onConfirm={() => void handlePurge()}
          onCancel={() => setConfirmPurge(false)}
        />
      )}
    </li>
  );
}
