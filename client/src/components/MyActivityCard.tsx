import { activityStatusBadgeClass } from "../types/activity";
import axios from "axios";
import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Hammer,
  Images,
  MapPin,
  MessageCircle,
  Package,
  Pause,
  Play,
  RotateCw,
  SkipForward,
  Trash2,
  Video,
  Wrench,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { translateApiError, translateErrorCode } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useOfflineEvidenceQueue } from "../hooks/useOfflineEvidenceQueue";
import { sendOrQueue } from "../offline/outbox";
import {
  discardPendingEvidence,
  enqueueEvidence,
  EVIDENCE_UPLOADED_EVENT,
  flushEvidenceQueue,
  releaseClaimedEvidence,
  updatePendingEvidence,
  uploadPendingEvidence,
  type PendingEvidence,
} from "../offline/evidenceQueue";
import { VideoTooLargeError } from "../utils/directVideoUpload";
import { requestScreenWakeLock } from "../utils/wakeLock";
import { ActivityTimeLine } from "./ActivityTimeLine";
import { MaterialUsagePanel } from "./MaterialUsagePanel";
import { translateStatus } from "../i18n/statusLabel";
import { ACTIVITY_PAUSE_REASONS } from "../types/activity";
import type { Activity, ActivityPauseReason, ActivityStatus } from "../types/activity";
import { applyLocalStatus, workerTimer } from "../utils/activityTimer";
import type { WorkerTimer } from "../utils/activityTimer";
import type { Evidence } from "../types/evidence";
import type { ProjectWorkType } from "../types/project";
import { resolveMapsUrl } from "../utils/mapsUrl";
import { reportLocation } from "../utils/reportLocation";
import { CameraCaptureModal } from "./CameraCaptureModal";
import { VideoRecorderModal } from "./VideoRecorderModal";
import { canRecordInApp } from "../utils/canRecordInApp";
import { ConfirmDialog } from "./ConfirmDialog";
import { MediaFilePreview } from "./MediaFilePreview";
import { MediaLightbox } from "./MediaLightbox";
import type { LightboxMedia } from "./MediaLightbox";
import { MediaThumb } from "./MediaThumb";

function formatScheduledDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Sin imagen de referencia: icono segun el tipo de trabajo del proyecto, para
// que la tarjeta siga teniendo algo "protagonista" arriba en vez de quedar vacia.
const WORK_TYPE_ICONS: Record<ProjectWorkType, LucideIcon> = {
  INSTALACION_NUEVA: Zap,
  REMODELACION: Hammer,
  MANTENIMIENTO: Wrench,
  REPARACION_EMERGENCIA: AlertTriangle,
  INSPECCION: ClipboardCheck,
};

interface MyActivityCardProps {
  activity: Activity;
  onActivityUpdated: (activity: Activity) => void;
  /** Clase extra para el <li> -- usada por TodayPage para la franja de color
   * por estado (ver activity-card--stripe-* en index.css), sin duplicar el
   * resto de la tarjeta. */
  className?: string;
  /** Dentro de la carpeta de un proyecto el nombre ya esta arriba: no repetirlo. */
  hideProject?: boolean;
}

/**
 * Próximo estado al que el trabajador asignado puede pasar, segun SU tiempo
 * (cada tecnico inicia, pausa y reanuda el suyo), o null si ya no hay nada.
 */
function nextStatusFor(status: ActivityStatus, timer: WorkerTimer | null): ActivityStatus | null {
  // Rechazada: se retoma para rehacerla y volver a mandar la evidencia.
  if (status === "PENDIENTE" || status === "RECHAZADA") {
    return "EN_PROGRESO";
  }
  if (status === "EN_PROGRESO" || status === "PAUSADA") {
    if (!timer || timer.state === "running") {
      return status === "EN_PROGRESO" ? "COMPLETADA" : "EN_PROGRESO";
    }
    return "EN_PROGRESO";
  }
  return null;
}

// Solo se puede omitir una actividad todavia activa (mismo criterio que el backend).
const SKIPPABLE_STATUSES: ActivityStatus[] = ["PENDIENTE", "EN_PROGRESO", "PAUSADA", "RECHAZADA"];

function activityStatusBadgeClassName(status: ActivityStatus): string {
  return activityStatusBadgeClass(status);
}

export function MyActivityCard({ activity, onActivityUpdated, className, hideProject = false }: MyActivityCardProps) {
  const { t } = useTranslation(["activities", "stock", "common"]);
  const { user } = useAuth();

  const [isChangingStatus, setIsChangingStatus] = useState(false);
  const [isPauseChoiceOpen, setIsPauseChoiceOpen] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [isSkipFormOpen, setIsSkipFormOpen] = useState(false);
  const [skipReason, setSkipReason] = useState("");
  const [isSkipping, setIsSkipping] = useState(false);
  const [skipError, setSkipError] = useState<string | null>(null);

  const [evidenceToRemove, setEvidenceToRemove] = useState<Evidence | null>(null);
  const [isRemovingEvidence, setIsRemovingEvidence] = useState(false);
  const [removeEvidenceError, setRemoveEvidenceError] = useState<string | null>(null);

  const [isUploadFormOpen, setIsUploadFormOpen] = useState(false);
  const [isUsageOpen, setIsUsageOpen] = useState(false);
  // Varias fotos y/o videos en una sola subida (cada uno queda como una evidencia).
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [uploadHint, setUploadHint] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isRecorderOpen, setIsRecorderOpen] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [uploadDescription, setUploadDescription] = useState("");
  // "Es la ultima evidencia": al subirla la actividad queda terminada a esa hora.
  const [finishWithUpload, setFinishWithUpload] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [isEvidencesOpen, setIsEvidencesOpen] = useState(false);
  const [evidences, setEvidences] = useState<Evidence[] | null>(null);
  const [isLoadingEvidences, setIsLoadingEvidences] = useState(false);
  const [evidencesError, setEvidencesError] = useState<string | null>(null);

  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  const { pendingEvidences, discard: discardOfflineEvidence, retry: retryOfflineEvidence } =
    useOfflineEvidenceQueue(activity.id);

  // La cola subio en segundo plano una evidencia de esta actividad (se habian
  // salido de la app a mitad): se pone al dia la lista y el contador.
  const latestActivity = useRef(activity);
  latestActivity.current = activity;
  const isEvidencesOpenRef = useRef(isEvidencesOpen);
  isEvidencesOpenRef.current = isEvidencesOpen;
  useEffect(() => {
    function handleUploaded(event: Event) {
      if ((event as CustomEvent<{ activityId: string }>).detail?.activityId !== activity.id) {
        return;
      }
      const current = latestActivity.current;
      onActivityUpdated({ ...current, _count: { evidences: (current._count?.evidences ?? 0) + 1 } });
      if (isEvidencesOpenRef.current) {
        void loadEvidences();
      }
    }
    window.addEventListener(EVIDENCE_UPLOADED_EVENT, handleUploaded);
    return () => window.removeEventListener(EVIDENCE_UPLOADED_EVENT, handleUploaded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity.id]);

  const myTimer = user ? workerTimer(activity, user.id) : null;
  const nextStatus = nextStatusFor(activity.status, myTimer);
  // Lo que ve el tecnico es su propio estado: si el pauso, su tarjeta dice
  // Pausada aunque el companero siga trabajando.
  const myStatus: ActivityStatus =
    myTimer?.state === "paused" ? "PAUSADA" : myTimer?.state === "running" ? "EN_PROGRESO" : activity.status;
  const canPause = myTimer ? myTimer.state === "running" : activity.status === "EN_PROGRESO";
  const isSkippable = SKIPPABLE_STATUSES.includes(activity.status);
  // Se puede terminar con la evidencia mientras no este ya terminada/cerrada.
  const canFinishWithUpload = ["PENDIENTE", "EN_PROGRESO", "PAUSADA", "RECHAZADA"].includes(activity.status);
  const ReferencePlaceholderIcon = activity.project?.workType ? WORK_TYPE_ICONS[activity.project.workType] : null;
  const directionsUrl = resolveMapsUrl(activity.project?.mapsUrl, activity.project?.address);

  async function handleStatusChange(target: ActivityStatus | null = nextStatus, pauseReason?: ActivityPauseReason) {
    if (!target) {
      return;
    }
    setIsPauseChoiceOpen(false);
    setStatusError(null);
    setIsChangingStatus(true);
    // Hora real del toque (si no hay senal, el envio llega despues).
    const at = new Date().toISOString();
    try {
      const result = await sendOrQueue<{ activity: Activity }>({
        userId: user!.id,
        kind: "activityStatus",
        label: t("offline.label.activityStatus", { ns: "common", title: activity.title }),
        method: "patch",
        url: `/activities/${activity.id}/status`,
        json: { status: target, at, ...(pauseReason ? { pauseReason } : {}) },
        // Si ya estaba en ese estado (el envio anterior si llego), no hay nada que corregir.
        okErrorCodes: ["INVALID_STATUS_TRANSITION"],
      });
      reportLocation(user?.id, "ACTIVIDAD", `${translateStatus(t, "common", "activityStatus", target)}: ${activity.title}`);
      // Sin conexion: se muestra el nuevo estado ya, y se confirma al enviarse.
      onActivityUpdated(
        result.queued
          ? applyLocalStatus(activity, user!.id, target, at, pauseReason)
          : result.data.activity,
      );
    } catch (error) {
      setStatusError(translateApiError(t, error));
    } finally {
      setIsChangingStatus(false);
    }
  }

  async function handleSkip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSkipError(null);
    setIsSkipping(true);
    try {
      const response = await apiClient.patch<{ activity: Activity }>(`/activities/${activity.id}/skip`, {
        reason: skipReason,
      });
      setSkipReason("");
      setIsSkipFormOpen(false);
      reportLocation(user?.id, "ACTIVIDAD", `${t("mine.skipFormTitle", { ns: "activities" })}: ${activity.title}`);
      onActivityUpdated(response.data.activity);
    } catch (error) {
      setSkipError(translateApiError(t, error));
    } finally {
      setIsSkipping(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    if (files.length > 0) {
      setSelectedFiles((current) => [...current, ...files]);
    }
    // Permite volver a elegir el mismo archivo / tomar otra foto.
    event.target.value = "";
  }

  // En celular capture="environment" abre la camara nativa; en computador ese
  // atributo se ignora, asi que se usa la webcam dentro de la app.
  function handleTakePhoto() {
    const isTouchDevice = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    const hasWebcamApi = Boolean(navigator.mediaDevices?.getUserMedia);
    if (hasWebcamApi && !isTouchDevice) {
      setIsCameraOpen(true);
    } else {
      cameraInputRef.current?.click();
    }
  }

  async function loadEvidences() {
    setIsLoadingEvidences(true);
    setEvidencesError(null);
    try {
      const response = await apiClient.get<{ evidences: Evidence[] }>(`/activities/${activity.id}/evidences`);
      setEvidences(response.data.evidences);
    } catch (error) {
      setEvidencesError(translateApiError(t, error));
    } finally {
      setIsLoadingEvidences(false);
    }
  }

  async function handleToggleEvidences() {
    const opening = !isEvidencesOpen;
    setIsEvidencesOpen(opening);
    if (opening && evidences === null) {
      await loadEvidences();
    }
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadError(null);

    if (selectedFiles.length === 0) {
      setUploadError(t("errors.api.IMAGE_REQUIRED", { ns: "common" }));
      return;
    }
    if (!uploadDescription.trim()) {
      setUploadError(t("mine.descriptionRequired", { ns: "activities" }));
      return;
    }

    setIsUploading(true);
    reportLocation(user?.id, "EVIDENCIA", activity.title);
    const total = selectedFiles.length;
    let uploaded = 0;
    let queuedOffline = false;
    // Hora en que el tecnico termino: la de ahora, aunque se suba despues sin señal.
    const finishedAt = canFinishWithUpload && finishWithUpload ? new Date().toISOString() : undefined;
    let finishedActivity: Activity | null = null;
    // Primero todo queda guardado en el telefono (IndexedDB): si se salen de
    // la app, apagan la pantalla o se cae la señal a mitad, nada se pierde y
    // la cola lo termina de subir sola al volver a abrir la app (Layout).
    const items: PendingEvidence[] = [];
    let remainingFiles = [...selectedFiles];
    const wakeLock = await requestScreenWakeLock();
    try {
      for (const [index, file] of selectedFiles.entries()) {
        const isLastFile = index === selectedFiles.length - 1;
        const input = { activityId: activity.id, file, description: uploadDescription, finishedAt: isLastFile ? finishedAt : undefined };
        try {
          items.push(await enqueueEvidence(input, { claim: true }));
        } catch {
          // Sin espacio en el telefono: se sube igual, solo que sin respaldo.
          items.push({ ...input, id: crypto.randomUUID(), createdAt: Date.now(), status: "uploading" });
        }
      }
      setUploadHint(true);

      // Uno por uno (cada archivo es una evidencia con la misma descripcion).
      for (const [index, item] of items.entries()) {
        const current = index + 1;
        setUploadProgress(t("mine.uploadingProgress", { ns: "activities", current, total }));
        try {
          const result = await uploadPendingEvidence(item, (percent) =>
            setUploadProgress(t("mine.uploadingVideoProgress", { ns: "activities", current, total, percent })),
          );
          finishedActivity = result ?? finishedActivity;
          await discardPendingEvidence(item.id).catch(() => undefined);
          uploaded += 1;
          remainingFiles = remainingFiles.slice(1);
        } catch (error) {
          // Sin respuesta del servidor (offline, DNS, timeout, app suspendida):
          // lo que falta ya esta en la cola y se sube solo cuando se pueda.
          if (axios.isAxiosError(error) && !error.response) {
            for (const pending of items.slice(index)) {
              await updatePendingEvidence(pending.id, { status: "pending" }).catch(() => undefined);
              releaseClaimedEvidence(pending.id);
            }
            queuedOffline = true;
            void flushEvidenceQueue();
            break;
          }
          // Rechazo real: se saca de la cola lo que falta y se devuelve al formulario.
          for (const pending of items.slice(index)) {
            await discardPendingEvidence(pending.id).catch(() => undefined);
          }
          throw error;
        }
      }
      setSelectedFiles([]);
      setUploadDescription("");
      setFinishWithUpload(false);
      setIsUploadFormOpen(false);
      if (queuedOffline) {
        setIsEvidencesOpen(true);
      }
    } catch (error) {
      // Lo que ya subio se quita de la lista; queda lo que falta para reintentar.
      setSelectedFiles(remainingFiles);
      setIsUploadFormOpen(true);
      setUploadError(
        error instanceof VideoTooLargeError
          ? translateErrorCode(t, "VIDEO_TOO_LARGE")
          : translateApiError(t, error),
      );
    } finally {
      void wakeLock?.release().catch(() => undefined);
      setIsUploading(false);
      setUploadProgress(null);
      setUploadHint(false);
      if (uploaded > 0) {
        if (isEvidencesOpen) {
          await loadEvidences();
        }
        // El padre solo carga activity._count una vez: se suma en el cliente
        // para que "Ver evidencias" quede al dia sin otra consulta.
        onActivityUpdated(
          finishedActivity ?? {
            ...activity,
            _count: { evidences: (activity._count?.evidences ?? 0) + uploaded },
          },
        );
      }
    }
  }

  async function handleRemoveEvidence() {
    if (!evidenceToRemove) {
      return;
    }
    setRemoveEvidenceError(null);
    setIsRemovingEvidence(true);
    try {
      await apiClient.delete(`/evidences/${evidenceToRemove.id}`);
      setEvidences((current) => current?.filter((evidence) => evidence.id !== evidenceToRemove.id) ?? null);
      // Mismo ajuste que handleUpload, restando en vez de sumar.
      onActivityUpdated({
        ...activity,
        _count: { evidences: Math.max(0, (activity._count?.evidences ?? 0) - 1) },
      });
      setEvidenceToRemove(null);
    } catch (error) {
      setRemoveEvidenceError(translateApiError(t, error));
    } finally {
      setIsRemovingEvidence(false);
    }
  }

  return (
    <li className={className ? `card ${className}` : "card"}>
      <div className="activity-reference">
        {activity.referenceImageUrl ? (
          <MediaThumb
            url={activity.referenceImageUrl}
            mediaType={activity.referenceMediaType}
            alt={t("referenceImageAlt", { ns: "activities" })}
            className="activity-reference-image"
            onClick={() =>
              setLightboxMedia({
                url: activity.referenceImageUrl as string,
                mediaType: activity.referenceMediaType,
                alt: t("referenceImageAlt", { ns: "activities" }),
              })
            }
          />
        ) : ReferencePlaceholderIcon ? (
          // Sin foto: solo el icono del tipo de trabajo, si el proyecto tiene
          // uno; si no, nada (el bloque con un icono de imagen no decia nada).
          <div className="activity-reference-placeholder">
            <ReferencePlaceholderIcon size={24} aria-hidden="true" />
          </div>
        ) : null}
      </div>

      <div className="card-header">
        <span className="card-title">{activity.title}</span>
        <span className="card-header-badges">
          <span className={activityStatusBadgeClassName(myStatus)}>
            {translateStatus(t, "common", "activityStatus", myStatus)}
          </span>
          {activity.category && (
            <span className="status-badge status-badge--muted">
              {translateStatus(t, "activities", "category", activity.category)}
            </span>
          )}
        </span>
      </div>

      {activity.project && !hideProject && (
        <span className="card-meta">
          {t("mine.project", { ns: "activities" })}: {activity.project.name}
        </span>
      )}

      {activity.scheduledDate && (
        <span className="card-meta">
          {t("scheduledDateMeta", { ns: "activities", date: formatScheduledDate(activity.scheduledDate) })}
        </span>
      )}

      <ActivityTimeLine activity={activity} userId={user?.id} />

      {activity.status === "RECHAZADA" && (
        <p className="form-error" role="status">
          {t("mine.rejectedHint", { ns: "activities" })}
        </p>
      )}

      {activity.status === "OMITIDA" && activity.skipReason && (
        <p className="card-description">
          {t("skipReasonLabel", { ns: "activities" })}: {activity.skipReason}
        </p>
      )}

      {activity.description && <p className="card-description">{activity.description}</p>}

      <div className="activity-actions">
        {nextStatus && (
          <button
            type="button"
            className="activity-action-button activity-action-button--primary activity-action-button--wide"
            onClick={() => void handleStatusChange()}
            disabled={isChangingStatus}
          >
            {nextStatus === "EN_PROGRESO" ? (
              <Play size={18} aria-hidden="true" />
            ) : (
              <CheckCircle2 size={18} aria-hidden="true" />
            )}
            <span>
              {nextStatus === "EN_PROGRESO"
                ? myTimer?.state === "paused" || (!myTimer && activity.status === "PAUSADA")
                  ? t("mine.resumeButton", { ns: "activities" })
                  : activity.status === "RECHAZADA"
                    ? t("mine.resumeRejected", { ns: "activities" })
                    : t("mine.startButton", { ns: "activities" })
                : t("mine.completeButton", { ns: "activities" })}
            </span>
          </button>
        )}
        {canPause && !isPauseChoiceOpen && (
          <button
            type="button"
            className="activity-action-button activity-action-button--secondary activity-action-button--wide"
            onClick={() => setIsPauseChoiceOpen(true)}
            disabled={isChangingStatus}
          >
            <Pause size={18} aria-hidden="true" />
            <span>{t("mine.pauseButton", { ns: "activities" })}</span>
          </button>
        )}
        {canPause && isPauseChoiceOpen && (
          <div className="activity-pause-choice" role="group" aria-label={t("mine.pauseWhy", { ns: "activities" })}>
            <span className="activity-pause-choice__title">{t("mine.pauseWhy", { ns: "activities" })}</span>
            {ACTIVITY_PAUSE_REASONS.map((reason) => (
              <button
                key={reason}
                type="button"
                className="activity-action-button activity-action-button--secondary"
                disabled={isChangingStatus}
                onClick={() => void handleStatusChange("PAUSADA", reason)}
              >
                {t(`pauseReason.${reason}`, { ns: "activities" })}
              </button>
            ))}
            <button type="button" className="activity-skip-link" onClick={() => setIsPauseChoiceOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        )}
        <div className="activity-actions-grid">
          <button
            type="button"
            className="activity-action-button activity-action-button--secondary"
            onClick={() => setIsUploadFormOpen((open) => !open)}
          >
            <Camera size={18} aria-hidden="true" />
            <span>{t("mine.uploadButton", { ns: "activities" })}</span>
          </button>
          <button
            type="button"
            className="activity-action-button activity-action-button--secondary"
            onClick={() => void handleToggleEvidences()}
          >
            <Images size={18} aria-hidden="true" />
            <span>
              {isEvidencesOpen
                ? t("mine.hideEvidencesButton", { ns: "activities" })
                : pendingEvidences.length > 0
                  ? t("mine.viewEvidencesButtonWithPending", {
                      ns: "activities",
                      count: activity._count?.evidences ?? 0,
                      pendingCount: pendingEvidences.length,
                    })
                  : t("mine.viewEvidencesButton", { ns: "activities", count: activity._count?.evidences ?? 0 })}
            </span>
          </button>
          <button
            type="button"
            className="activity-action-button activity-action-button--secondary"
            onClick={() => setIsUsageOpen((open) => !open)}
          >
            <Package size={18} aria-hidden="true" />
            <span>{t("usageButton", { ns: "stock" })}</span>
          </button>
          {directionsUrl && (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noreferrer"
              className="activity-action-button activity-action-button--secondary"
            >
              <MapPin size={18} aria-hidden="true" />
              <span>{t("mine.directionsButton", { ns: "activities" })}</span>
            </a>
          )}
          <Link
            to={`/projects/${activity.projectId}/chat`}
            state={{ projectName: activity.project?.name }}
            className="activity-action-button activity-action-button--secondary"
          >
            <MessageCircle size={18} aria-hidden="true" />
            <span>{t("mine.chatButton", { ns: "activities" })}</span>
          </Link>
        </div>
        {isSkippable && (
          <button
            type="button"
            className="activity-skip-link"
            onClick={() => setIsSkipFormOpen((open) => !open)}
          >
            <SkipForward size={18} aria-hidden="true" />
            <span>{t("mine.skipButton", { ns: "activities" })}</span>
          </button>
        )}
      </div>

      {statusError && (
        <p className="form-error" role="alert">
          {statusError}
        </p>
      )}

      {isUsageOpen && <MaterialUsagePanel projectId={activity.projectId} activityId={activity.id} />}

      {isSkipFormOpen && (
        <form className="inline-form" onSubmit={(event) => void handleSkip(event)}>
          <h2>{t("mine.skipFormTitle", { ns: "activities" })}</h2>
          <label>
            {t("mine.skipReasonInputLabel", { ns: "activities" })}
            <textarea
              value={skipReason}
              onChange={(event) => setSkipReason(event.target.value)}
              maxLength={500}
              required
              minLength={1}
            />
          </label>
          {skipError && (
            <p className="form-error" role="alert">
              {skipError}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={isSkipping}>
              {isSkipping ? t("mine.skipSubmitting", { ns: "activities" }) : t("mine.skipSubmit", { ns: "activities" })}
            </button>
            <button type="button" onClick={() => setIsSkipFormOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </form>
      )}

      {isUploadFormOpen && (
        <form className="inline-form" onSubmit={(event) => void handleUpload(event)}>
          <h2>{t("mine.uploadFormTitle", { ns: "activities" })}</h2>
          <div className="evidence-source">
            <span className="evidence-source__label">{t("mine.imageLabel", { ns: "activities" })}</span>
            <div className="evidence-source__buttons">
              <button type="button" onClick={handleTakePhoto}>
                <Camera size={18} aria-hidden="true" />
                {t("mine.takePhoto", { ns: "activities" })}
              </button>
              <button
                type="button"
                onClick={() => (canRecordInApp() ? setIsRecorderOpen(true) : videoInputRef.current?.click())}
              >
                <Video size={18} aria-hidden="true" />
                {t("mine.recordVideo", { ns: "activities" })}
              </button>
              <button type="button" onClick={() => galleryInputRef.current?.click()}>
                <Images size={18} aria-hidden="true" />
                {t("mine.chooseFile", { ns: "activities" })}
              </button>
            </div>
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={handleFileChange} />
            <input ref={videoInputRef} type="file" accept="video/*" capture="environment" hidden onChange={handleFileChange} />
            <input ref={galleryInputRef} type="file" accept="image/*,video/*" multiple hidden onChange={handleFileChange} />
            <span className="form-hint">{t("mine.multipleHint", { ns: "activities" })}</span>
          </div>
          {selectedFiles.length > 0 && (
            <ul className="evidence-selected">
              {selectedFiles.map((file, index) => (
                <li key={`${file.name}-${file.size}-${index}`} className="evidence-selected__item">
                  <MediaFilePreview file={file} />
                  <button
                    type="button"
                    className="evidence-selected__remove"
                    aria-label={t("mine.removeSelected", { ns: "activities" })}
                    onClick={() => setSelectedFiles((current) => current.filter((_, i) => i !== index))}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label>
            {t("mine.descriptionLabel", { ns: "activities" })}
            <textarea
              value={uploadDescription}
              onChange={(event) => setUploadDescription(event.target.value)}
              maxLength={500}
              required
              minLength={1}
            />
          </label>
          {canFinishWithUpload && (
            <label className="checkbox-label finish-with-evidence">
              <input
                type="checkbox"
                checked={finishWithUpload}
                onChange={(event) => setFinishWithUpload(event.target.checked)}
              />
              <span>
                <strong>{t("mine.finishWithEvidence", { ns: "activities" })}</strong>
                <span className="form-hint">{t("mine.finishWithEvidenceHint", { ns: "activities" })}</span>
              </span>
            </label>
          )}
          {uploadError && (
            <p className="form-error" role="alert">
              {uploadError}
            </p>
          )}
          {uploadHint && (
            <p className="form-hint upload-safe-hint" role="status">
              {t("mine.uploadSafeHint", { ns: "activities" })}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={isUploading}>
              {isUploading
                ? (uploadProgress ?? t("mine.uploadSubmitting", { ns: "activities" }))
                : t("mine.uploadSubmit", { ns: "activities" })}
            </button>
            <button type="button" onClick={() => setIsUploadFormOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </form>
      )}

      {isRecorderOpen && (
        <VideoRecorderModal
          onRecorded={(file) => {
            setSelectedFiles((current) => [...current, file]);
            setIsRecorderOpen(false);
          }}
          onCancel={() => setIsRecorderOpen(false)}
          onUseNativeCamera={() => {
            setIsRecorderOpen(false);
            videoInputRef.current?.click();
          }}
        />
      )}

      {isCameraOpen && (
        <CameraCaptureModal
          title={t("mine.uploadFormTitle", { ns: "activities" })}
          facingMode="environment"
          filePrefix="evidencia"
          onCapture={(file) => {
            setSelectedFiles((current) => [...current, file]);
            setIsCameraOpen(false);
          }}
          onCancel={() => setIsCameraOpen(false)}
          onUseFile={() => {
            setIsCameraOpen(false);
            galleryInputRef.current?.click();
          }}
        />
      )}

      {isEvidencesOpen && (
        <div className="evidence-list">
          {pendingEvidences.map((pending) => (
            <div key={pending.id} className="evidence-row evidence-row--pending">
              <MediaFilePreview file={pending.file} />
              <span className={`status-badge ${pending.status === "failed" ? "status-badge--danger" : "status-badge--warning"}`}>
                <Clock size={14} aria-hidden="true" />
                {pending.status === "failed"
                  ? t("mine.pendingUploadFailed", { ns: "activities" })
                  : t("mine.pendingUpload", { ns: "activities" })}
              </span>
              {pending.status === "failed" && (
                <>
                  <p className="form-error" role="alert">
                    {translateErrorCode(t, pending.lastErrorCode)}
                  </p>
                  <div className="evidence-pending-actions">
                    <button type="button" onClick={() => void retryOfflineEvidence(pending.id)}>
                      <RotateCw size={16} aria-hidden="true" />
                      {t("mine.pendingUploadRetryButton", { ns: "activities" })}
                    </button>
                    <button
                      type="button"
                      className="evidence-remove-button"
                      onClick={() => void discardOfflineEvidence(pending.id)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      {t("mine.pendingUploadDiscardButton", { ns: "activities" })}
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}

          {isLoadingEvidences && <p className="page-loading">{t("loading", { ns: "common" })}</p>}
          {!isLoadingEvidences && evidencesError && (
            <p className="form-error" role="alert">
              {evidencesError}
            </p>
          )}
          {!isLoadingEvidences &&
            !evidencesError &&
            evidences &&
            (evidences.length === 0 && pendingEvidences.length === 0 ? (
              <p>{t("mine.noEvidences", { ns: "activities" })}</p>
            ) : (
              evidences.map((evidence) => (
                <div key={evidence.id} className="evidence-row">
                  {evidence.mediaDeletedAt ? (
                    <div className="evidence-media-deleted">{t("evidences:mediaDeleted")}</div>
                  ) : (
                  <MediaThumb
                    url={evidence.imageUrl}
                    mediaType={evidence.mediaType}
                    alt={evidence.description ?? ""}
                    onClick={() =>
                      setLightboxMedia({
                        url: evidence.imageUrl,
                        mediaType: evidence.mediaType,
                        alt: evidence.description ?? "",
                      })
                    }
                  />
                  )}
                  <span className="status-badge">{translateStatus(t, "common", "evidenceStatus", evidence.status)}</span>
                  {evidence.uploadedById === user?.id && evidence.status === "PENDIENTE" && (
                    <button type="button" className="evidence-remove-button" onClick={() => setEvidenceToRemove(evidence)}>
                      {t("mine.removeEvidenceButton", { ns: "activities" })}
                    </button>
                  )}
                </div>
              ))
            ))}
        </div>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />

      {evidenceToRemove && (
        <ConfirmDialog
          title={t("mine.removeEvidenceTitle", { ns: "activities" })}
          message={t("mine.removeEvidenceConfirm", { ns: "activities" })}
          confirmLabel={t("mine.removeEvidenceButton", { ns: "activities" })}
          isConfirming={isRemovingEvidence}
          error={removeEvidenceError}
          onConfirm={() => void handleRemoveEvidence()}
          onCancel={() => {
            setEvidenceToRemove(null);
            setRemoveEvidenceError(null);
          }}
        />
      )}
    </li>
  );
}
