import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Circle, Pause, Play, RotateCcw, Square, X } from "lucide-react";

interface VideoRecorderModalProps {
  onRecorded: (file: File) => void;
  onCancel: () => void;
  /** Sin camara o sin permiso: la camara normal del telefono, como antes. */
  onUseNativeCamera: () => void;
}

type RecorderState = "starting" | "ready" | "recording" | "paused" | "review" | "denied" | "unavailable";

// Calidad pensada para evidencias: 720p a ~1.2 Mbps, unos 9 MB por minuto
// (la camara normal del telefono graba 10-20 veces mas pesado).
const VIDEO_BITS_PER_SECOND = 1_200_000;
const AUDIO_BITS_PER_SECOND = 64_000;
const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

function pickMimeType(): string | undefined {
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported?.(type));
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Grabar el video de la evidencia dentro de la app: mas liviano que el de la
 * camara del telefono (sube mucho mas rapido) y con Pausar / Seguir, para
 * grabar varias partes del trabajo en un solo video corto. */
export function VideoRecorderModal({ onRecorded, onCancel, onUseNativeCamera }: VideoRecorderModalProps) {
  const { t } = useTranslation(["activities", "common"]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const deliverRef = useRef(true);
  const [state, setState] = useState<RecorderState>("starting");
  const [seconds, setSeconds] = useState(0);
  // Al terminar se muestra el video para revisarlo antes de subirlo.
  const [recorded, setRecorded] = useState<{ file: File; url: string } | null>(null);

  // El video de revision vive en memoria: se libera al cambiarlo o al cerrar.
  useEffect(() => {
    if (!recorded) {
      return;
    }
    return () => URL.revokeObjectURL(recorded.url);
  }, [recorded]);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(async () => {
    setState("starting");
    stopStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } },
        audio: true,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setState("ready");
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      setState(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable");
    }
  }, [stopStream]);

  useEffect(() => {
    deliverRef.current = true;
    void startCamera();
    return () => {
      deliverRef.current = false;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      stopStream();
    };
  }, [startCamera, stopStream]);

  // Cronometro: solo cuenta mientras graba (no en pausa).
  useEffect(() => {
    if (state !== "recording") {
      return;
    }
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [state]);

  const finish = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  }, []);

  // Si se salen de la app grabando, se pausa; al volver, si el telefono ya
  // apago la camara, se entrega lo grabado hasta ahi en vez de perderlo.
  useEffect(() => {
    function handleVisibility() {
      const recorder = recorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        return;
      }
      if (document.visibilityState === "hidden") {
        if (recorder.state === "recording") {
          recorder.pause();
          setState("paused");
        }
      } else if (streamRef.current?.getVideoTracks().some((track) => track.readyState === "ended")) {
        finish();
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [finish]);

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) {
      return;
    }
    const mimeType = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      });
    } catch {
      setState("unavailable");
      return;
    }
    chunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };
    recorder.onstop = () => {
      stopStream();
      if (!deliverRef.current || chunksRef.current.length === 0) {
        return;
      }
      const type = (recorder.mimeType || mimeType || "video/webm").split(";")[0];
      const extension = type === "video/mp4" ? "mp4" : "webm";
      const blob = new Blob(chunksRef.current, { type });
      const file = new File([blob], `evidencia-${Date.now()}.${extension}`, { type });
      setRecorded({ file, url: URL.createObjectURL(file) });
      setState("review");
    };
    recorderRef.current = recorder;
    // Pedazos cada segundo: si algo se corta, lo grabado hasta ahi queda.
    recorder.start(1000);
    setSeconds(0);
    setState("recording");
  }

  function togglePause() {
    const recorder = recorderRef.current;
    if (!recorder) {
      return;
    }
    if (recorder.state === "recording") {
      recorder.pause();
      setState("paused");
    } else if (recorder.state === "paused") {
      recorder.resume();
      setState("recording");
    }
  }

  function acceptRecorded() {
    if (recorded) {
      onRecorded(recorded.file);
    }
  }

  function recordAgain() {
    setRecorded(null);
    setSeconds(0);
    void startCamera();
  }

  function cancel() {
    deliverRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    stopStream();
    onCancel();
  }

  const isActive = state === "recording" || state === "paused";

  return (
    <div className="modal-overlay" role="presentation">
      <div className="modal-panel camera-modal video-recorder" role="dialog" aria-modal="true" aria-label={t("recorder.title")}>
        <div className="camera-modal__header">
          <h2>{t("recorder.title")}</h2>
          <button type="button" onClick={cancel} aria-label={t("actions.cancel", { ns: "common" })}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {(state === "starting" || state === "ready" || isActive) && (
          <>
            <div className="video-recorder__stage">
              <video ref={videoRef} className="camera-modal__video" autoPlay playsInline muted />
              {isActive && (
                <span className={`video-recorder__time${state === "paused" ? " video-recorder__time--paused" : ""}`}>
                  {state === "paused" ? t("recorder.paused") : <Circle size={10} fill="currentColor" aria-hidden="true" />}{" "}
                  {formatDuration(seconds)}
                </span>
              )}
            </div>
            {state === "starting" && <p className="form-hint">{t("recorder.starting")}</p>}
            {state === "paused" && <p className="form-hint">{t("recorder.pausedHint")}</p>}
            <div className="form-actions video-recorder__controls">
              {!isActive ? (
                <button type="button" className="video-recorder__record" onClick={startRecording} disabled={state !== "ready"}>
                  <Circle size={18} fill="currentColor" aria-hidden="true" />
                  {t("recorder.start")}
                </button>
              ) : (
                <>
                  <button type="button" onClick={togglePause}>
                    {state === "paused" ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
                    {state === "paused" ? t("recorder.resume") : t("recorder.pause")}
                  </button>
                  <button type="button" className="video-recorder__finish" onClick={finish}>
                    <Square size={16} fill="currentColor" aria-hidden="true" />
                    {t("recorder.finish")}
                  </button>
                </>
              )}
            </div>
            {!isActive && (
              <button type="button" className="link-button" onClick={onUseNativeCamera}>
                {t("recorder.useNativeCamera")}
              </button>
            )}
          </>
        )}

        {state === "review" && recorded && (
          <>
            <video
              key={recorded.url}
              className="camera-modal__video video-recorder__review"
              src={recorded.url}
              controls
              autoPlay
              playsInline
            />
            <p className="form-hint">{t("recorder.reviewHint", { duration: formatDuration(seconds) })}</p>
            <div className="form-actions video-recorder__controls">
              <button type="button" onClick={recordAgain}>
                <RotateCcw size={18} aria-hidden="true" />
                {t("recorder.recordAgain")}
              </button>
              <button type="button" className="video-recorder__finish" onClick={acceptRecorded}>
                <Check size={18} aria-hidden="true" />
                {t("recorder.useVideo")}
              </button>
            </div>
          </>
        )}

        {(state === "denied" || state === "unavailable") && (
          <>
            <p className="form-error" role="alert">
              {state === "denied" ? t("recorder.permissionDenied") : t("recorder.unavailable")}
            </p>
            <div className="form-actions">
              {state === "denied" && (
                <button type="button" onClick={() => void startCamera()}>
                  {t("recorder.retry")}
                </button>
              )}
              <button type="button" onClick={onUseNativeCamera}>
                {t("recorder.useNativeCamera")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
