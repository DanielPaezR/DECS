import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { PunchType, TodayTimeStatus } from "../types/timeEntry";

export type ShiftState = "idle" | "working" | "onBreak";

/** validNextTypes ya es la unica fuente de verdad del estado (isValidPunchSequence
 * en el backend) — esto solo lo traduce a que pantalla mostrar, sin reimplementar
 * ninguna regla de la secuencia. */
function getShiftState(validNextTypes: PunchType[]): ShiftState {
  if (validNextTypes.length === 1 && validNextTypes[0] === "ALMUERZO_FIN") {
    return "onBreak";
  }
  if (validNextTypes.includes("SALIDA")) {
    return "working";
  }
  return "idle";
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function parseMinutesSinceMidnight(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

/** null si el trabajador no tiene horario configurado (no hay nada que
 * mostrar) — distinto de true/false, que si tiene uno cargado. */
function isWithinSchedule(scheduledStartTime: string | null, scheduledEndTime: string | null): boolean | null {
  if (!scheduledStartTime || !scheduledEndTime) {
    return null;
  }
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return nowMinutes >= parseMinutesSinceMidnight(scheduledStartTime) && nowMinutes <= parseMinutesSinceMidnight(scheduledEndTime);
}

/** Estado de marcacion de hoy + accion de marcar — logica compartida entre
 * MyHoursPage (con las tarjetas de horas semana/mes debajo) y la pantalla
 * "Hoy" (con las actividades del dia debajo). Cada pantalla llama este hook
 * una sola vez y le pasa el resultado a <ShiftPunchCard />, que solo
 * presenta -- asi ninguna de las dos pide el estado dos veces. */
export function useShiftPunch() {
  const { t } = useTranslation(["hours"]);

  const [status, setStatus] = useState<TodayTimeStatus | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPunching, setIsPunching] = useState<PunchType | null>(null);
  const [punchError, setPunchError] = useState<string | null>(null);
  // Solo dispara un re-render cada segundo para el cronometro -- el valor en
  // si no se usa, es puramente para "despertar" el calculo de formatElapsed.
  const [, setTick] = useState(0);
  // input[type=file] oculto, disparado por el boton "Iniciar jornada" --
  // capture="environment" abre la camara directo en celulares en vez de la
  // galeria (ver comentario en el input en ShiftPunchCard).
  const entradaPhotoInputRef = useRef<HTMLInputElement>(null);
  // Modal de camara (webcam) para computadores -- ver handleEntradaButtonClick.
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const response = await apiClient.get<TodayTimeStatus>("/time-entries/today/mine");
      setStatus(response.data);
      setLoadError(null);
    } catch (error) {
      setStatus(null);
      setLoadError(translateApiError(t, error));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Cronometro en vivo: re-renderiza cada segundo mientras hay una jornada
  // abierta, sin volver a pedirle nada al servidor (openEntradaAt ya trae la
  // hora exacta, el resto es aritmetica del lado del cliente).
  useEffect(() => {
    if (!status?.openEntradaAt) {
      return;
    }
    const interval = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(interval);
  }, [status?.openEntradaAt]);

  /** Mejor esfuerzo: nunca rechaza. Sin geolocalizacion disponible, permiso
   * denegado, o timeout, resuelve null -- la ubicacion no bloquea marcar
   * (solo la foto es obligatoria), mismo criterio que useGeofenceCheck.ts. */
  function getCurrentPositionSafely(): Promise<GeolocationPosition | null> {
    return new Promise((resolve) => {
      if (!("geolocation" in navigator)) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve(position),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
      );
    });
  }

  function handleEntradaButtonClick() {
    // Celular (puntero tactil): el input con capture="environment" abre la app
    // de camara nativa, mejor calidad y flujo que un video embebido. Computador:
    // ese mismo input solo abre el explorador de archivos (no deja tomar una
    // foto), asi que se usa la webcam via getUserMedia en un modal.
    const isTouchDevice = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    const hasWebcamApi = Boolean(navigator.mediaDevices?.getUserMedia);
    if (hasWebcamApi && !isTouchDevice) {
      setIsCameraOpen(true);
      return;
    }
    entradaPhotoInputRef.current?.click();
  }

  function handleCameraCaptured(file: File) {
    setIsCameraOpen(false);
    void handlePunch("ENTRADA", file);
  }

  function closeCamera() {
    setIsCameraOpen(false);
  }

  function handleCameraFallbackToFile() {
    setIsCameraOpen(false);
    entradaPhotoInputRef.current?.click();
  }

  async function handleEntradaPhotoSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Deja elegir la misma foto otra vez despues (ej. si el marcado fallo y
    // reintenta) -- sin esto, seleccionar el mismo archivo dos veces seguidas
    // no dispara el evento onChange la segunda vez.
    event.target.value = "";
    if (!file) {
      return;
    }
    await handlePunch("ENTRADA", file);
  }

  async function handlePunch(type: PunchType, photo?: File) {
    setPunchError(null);
    setIsPunching(type);
    try {
      if (photo) {
        const position = await getCurrentPositionSafely();
        const formData = new FormData();
        formData.append("type", type);
        formData.append("photo", photo);
        if (position) {
          formData.append("latitude", String(position.coords.latitude));
          formData.append("longitude", String(position.coords.longitude));
        }
        await apiClient.post("/time-entries", formData);
      } else {
        await apiClient.post("/time-entries", { type });
      }
      await loadStatus();
    } catch (error) {
      setPunchError(translateApiError(t, error));
    } finally {
      setIsPunching(null);
    }
  }

  const shiftState = status ? getShiftState(status.validNextTypes) : "idle";
  const elapsedLabel =
    status?.openEntradaAt && shiftState === "working"
      ? formatElapsed(Date.now() - new Date(status.openEntradaAt).getTime())
      : null;
  const withinSchedule = status ? isWithinSchedule(status.scheduledStartTime, status.scheduledEndTime) : null;

  return {
    status,
    loadError,
    isPunching,
    punchError,
    shiftState,
    elapsedLabel,
    withinSchedule,
    entradaPhotoInputRef,
    handleEntradaButtonClick,
    handleEntradaPhotoSelected,
    isCameraOpen,
    handleCameraCaptured,
    closeCamera,
    handleCameraFallbackToFile,
    handlePunch,
    reload: loadStatus,
  };
}

export type ShiftPunch = ReturnType<typeof useShiftPunch>;
