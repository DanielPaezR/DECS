import { useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Camera, Images, Package } from "lucide-react";
import { useTranslation } from "react-i18next";
import { translateApiError, translateErrorCode } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { isTopManagerRole } from "../types/auth";
import type { Activity } from "../types/activity";
import { isVideoFile, uploadEvidenceVideoDirectWithActivity, VideoTooLargeError } from "../utils/directVideoUpload";
import { MaterialUsagePanel } from "./MaterialUsagePanel";
import { MediaFilePreview } from "./MediaFilePreview";

interface ActivityHelpPanelProps {
  activity: Pick<Activity, "id" | "projectId" | "status" | "assignments">;
  /** La actividad quedo terminada con la ultima evidencia: el padre recarga. */
  onChanged: () => void | Promise<void>;
}

const FINISHABLE = ["PENDIENTE", "EN_PROGRESO", "PAUSADA", "RECHAZADA"];

/** "datetime-local" con la hora del celular/computadora. */
function nowLocalInput(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

/**
 * Administrador/Gerente cargan por el tecnico lo que este mando por fuera de
 * la app (WhatsApp, sin señal): evidencias de la actividad y el material que
 * uso (sale del stock del tecnico). Cada cosa queda con quien la cargo.
 */
export function ActivityHelpPanel({ activity, onChanged }: ActivityHelpPanelProps) {
  const { t } = useTranslation(["activities", "stock", "common"]);
  const { user } = useAuth();

  const [open, setOpen] = useState<"evidence" | "material" | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [description, setDescription] = useState("");
  const [finish, setFinish] = useState(false);
  const [finishedAt, setFinishedAt] = useState(nowLocalInput);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [technicianId, setTechnicianId] = useState(activity.assignments[0]?.userId ?? "");
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  if (!user || !isTopManagerRole(user.role)) {
    return null;
  }

  const canFinish = FINISHABLE.includes(activity.status);

  function toggle(panel: "evidence" | "material") {
    setOpen((current) => (current === panel ? null : panel));
    setError(null);
    setDone(null);
  }

  function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []);
    setFiles((current) => [...current, ...picked]);
    event.target.value = "";
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDone(null);
    if (files.length === 0) {
      setError(t("errors.api.IMAGE_REQUIRED", { ns: "common" }));
      return;
    }
    if (!description.trim()) {
      setError(t("mine.descriptionRequired", { ns: "activities" }));
      return;
    }
    const finishIso = canFinish && finish ? new Date(finishedAt).toISOString() : undefined;
    if (finishIso && new Date(finishIso).getTime() > Date.now()) {
      setError(t("help.finishedAtFuture", { ns: "activities" }));
      return;
    }

    setIsUploading(true);
    const remaining = [...files];
    let uploaded = 0;
    let finished = false;
    try {
      while (remaining.length > 0) {
        const file = remaining[0];
        const current = uploaded + 1;
        const finishThis = finishIso && remaining.length === 1 ? { finish: true as const, finishedAt: finishIso } : undefined;
        setProgress(t("mine.uploadingProgress", { ns: "activities", current, total: files.length }));
        if (isVideoFile(file)) {
          await uploadEvidenceVideoDirectWithActivity(
            activity.id,
            file,
            description,
            (percent) =>
              setProgress(t("mine.uploadingVideoProgress", { ns: "activities", current, total: files.length, percent })),
            finishThis,
          );
        } else {
          const formData = new FormData();
          formData.append("image", file);
          formData.append("description", description);
          if (finishThis) {
            formData.append("finish", "true");
            formData.append("finishedAt", finishThis.finishedAt);
          }
          await apiClient.post(`/activities/${activity.id}/evidences`, formData);
        }
        uploaded += 1;
        finished = finished || Boolean(finishThis);
        remaining.shift();
      }
      setFiles([]);
      setDescription("");
      setFinish(false);
      setDone(t("help.uploaded", { ns: "activities", count: uploaded }));
    } catch (uploadError) {
      setFiles(remaining);
      setError(
        uploadError instanceof VideoTooLargeError ? translateErrorCode(t, "VIDEO_TOO_LARGE") : translateApiError(t, uploadError),
      );
    } finally {
      setIsUploading(false);
      setProgress(null);
      // Solo si cambio el estado (termino): recargar la lista cierra este panel.
      if (finished) {
        await onChanged();
      }
    }
  }

  return (
    <div className="activity-help">
      <div className="card-actions">
        <button type="button" onClick={() => toggle("evidence")} aria-expanded={open === "evidence"}>
          <Camera size={16} aria-hidden="true" /> {t("help.evidenceButton", { ns: "activities" })}
        </button>
        {activity.assignments.length > 0 && (
          <button type="button" onClick={() => toggle("material")} aria-expanded={open === "material"}>
            <Package size={16} aria-hidden="true" /> {t("help.materialButton", { ns: "activities" })}
          </button>
        )}
      </div>

      {open === "evidence" && (
        <form className="inline-form" onSubmit={(event) => void handleUpload(event)}>
          <h2>{t("help.evidenceTitle", { ns: "activities" })}</h2>
          <p className="form-hint">{t("help.evidenceHint", { ns: "activities" })}</p>
          <div className="evidence-source">
            <div className="evidence-source__buttons">
              <button type="button" onClick={() => cameraRef.current?.click()}>
                <Camera size={18} aria-hidden="true" />
                {t("mine.takePhoto", { ns: "activities" })}
              </button>
              <button type="button" onClick={() => galleryRef.current?.click()}>
                <Images size={18} aria-hidden="true" />
                {t("mine.chooseFile", { ns: "activities" })}
              </button>
            </div>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={handleFiles} />
            <input ref={galleryRef} type="file" accept="image/*,video/*" multiple hidden onChange={handleFiles} />
            <span className="form-hint">{t("mine.multipleHint", { ns: "activities" })}</span>
          </div>
          {files.length > 0 && (
            <ul className="evidence-selected">
              {files.map((file, index) => (
                <li key={`${file.name}-${file.size}-${index}`} className="evidence-selected__item">
                  <MediaFilePreview file={file} />
                  <button
                    type="button"
                    className="evidence-selected__remove"
                    aria-label={t("mine.removeSelected", { ns: "activities" })}
                    onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label>
            {t("mine.descriptionLabel", { ns: "activities" })}
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} required />
          </label>
          {canFinish && (
            <label className="checkbox-label finish-with-evidence">
              <input type="checkbox" checked={finish} onChange={(event) => setFinish(event.target.checked)} />
              <span>
                <strong>{t("mine.finishWithEvidence", { ns: "activities" })}</strong>
                <span className="form-hint">{t("help.finishHint", { ns: "activities" })}</span>
              </span>
            </label>
          )}
          {canFinish && finish && (
            <label>
              {t("help.finishedAtLabel", { ns: "activities" })}
              <input
                type="datetime-local"
                value={finishedAt}
                max={nowLocalInput()}
                onChange={(event) => setFinishedAt(event.target.value)}
                required
              />
            </label>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {done && <p className="card-description">{done}</p>}
          <div className="form-actions">
            <button type="submit" disabled={isUploading}>
              {isUploading ? (progress ?? t("mine.uploadSubmitting", { ns: "activities" })) : t("mine.uploadSubmit", { ns: "activities" })}
            </button>
            <button type="button" onClick={() => setOpen(null)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </form>
      )}

      {open === "material" && (
        <div className="inline-form">
          <h2>{t("help.materialTitle", { ns: "activities" })}</h2>
          <label>
            {t("help.technicianLabel", { ns: "activities" })}
            <select value={technicianId} onChange={(event) => setTechnicianId(event.target.value)}>
              {activity.assignments.map((assignment) => (
                <option key={assignment.userId} value={assignment.userId}>
                  {assignment.user.name}
                </option>
              ))}
            </select>
          </label>
          <p className="form-hint">{t("help.materialHint", { ns: "activities" })}</p>
          {technicianId && (
            <MaterialUsagePanel key={technicianId} projectId={activity.projectId} activityId={activity.id} forUserId={technicianId} />
          )}
        </div>
      )}
    </div>
  );
}
