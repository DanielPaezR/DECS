import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, X } from "lucide-react";

interface CameraCaptureModalProps {
  onCapture: (file: File) => void;
  onCancel: () => void;
  /** Sin camara disponible: cae al selector de archivos de siempre. */
  onUseFile: () => void;
  /** Titulo del modal (por defecto, "Foto de entrada"). */
  title?: string;
  /** "user" (frontal, por defecto, para el ponche) o "environment" (trasera). */
  facingMode?: "user" | "environment";
  /** Prefijo del nombre del archivo (por defecto, "entrada"). */
  filePrefix?: string;
}

type CameraState = "starting" | "ready" | "denied" | "unavailable";

/** Foto tomada en el momento con la camara del dispositivo (getUserMedia),
 * para computadores donde un <input type="file"> solo abriria el explorador
 * de archivos, y para el ponche tambien en celulares (solo camara frontal, ver
 * useShiftPunch). */
export function CameraCaptureModal({ onCapture, onCancel, onUseFile, title, facingMode = "user", filePrefix = "entrada" }: CameraCaptureModalProps) {
  const { t } = useTranslation(["hours"]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [state, setState] = useState<CameraState>("starting");

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(async () => {
    setState("starting");
    stopStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setState("ready");
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      setState(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable");
    }
  }, [stopStream, facingMode]);

  useEffect(() => {
    void startCamera();
    return stopStream;
  }, [startCamera, stopStream]);

  function handleCapture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          return;
        }
        stopStream();
        onCapture(new File([blob], `${filePrefix}-${Date.now()}.jpg`, { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.9,
    );
  }

  return (
    <div className="modal-overlay" role="presentation">
      <div className="modal-panel camera-modal" role="dialog" aria-modal="true" aria-label={title ?? t("camera.title", { ns: "hours" })}>
        <div className="camera-modal__header">
          <h2>{title ?? t("camera.title", { ns: "hours" })}</h2>
          <button type="button" onClick={onCancel} aria-label={t("camera.cancel", { ns: "hours" })}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {(state === "starting" || state === "ready") && (
          <>
            <video ref={videoRef} className={facingMode === "user" ? "camera-modal__video camera-modal__video--mirror" : "camera-modal__video"} autoPlay playsInline muted />
            {state === "starting" && <p className="form-hint">{t("camera.starting", { ns: "hours" })}</p>}
            <div className="form-actions">
              <button type="button" className="punch-button punch-button--in" onClick={handleCapture} disabled={state !== "ready"}>
                <Camera size={18} aria-hidden="true" className="punch-button__icon" />
                {t("camera.capture", { ns: "hours" })}
              </button>
              <button type="button" onClick={onCancel}>
                {t("camera.cancel", { ns: "hours" })}
              </button>
            </div>
          </>
        )}

        {state === "denied" && (
          <>
            <p className="form-error" role="alert">
              {t("camera.permissionDenied", { ns: "hours" })}
            </p>
            <div className="form-actions">
              <button type="button" onClick={() => void startCamera()}>
                {t("camera.retry", { ns: "hours" })}
              </button>
              <button type="button" onClick={onCancel}>
                {t("camera.cancel", { ns: "hours" })}
              </button>
            </div>
          </>
        )}

        {state === "unavailable" && (
          <>
            <p className="form-error" role="alert">
              {t("camera.notFound", { ns: "hours" })}
            </p>
            <div className="form-actions">
              <button type="button" onClick={onUseFile}>
                {t("camera.useFile", { ns: "hours" })}
              </button>
              <button type="button" onClick={onCancel}>
                {t("camera.cancel", { ns: "hours" })}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
