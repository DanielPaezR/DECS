import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { isServerUnavailable } from "../offline/connectivity";
import { listOutbox, sendOrQueue, subscribeOutbox } from "../offline/outbox";
import type { PunchType, TodayTimeStatus } from "../types/timeEntry";

export type ShiftState = "idle" | "working" | "onBreak";

// Mismas reglas que isValidPunchSequence en el backend: sirve para mostrar el
// estado correcto mientras hay marcaciones guardadas sin enviar.
const NEXT_AFTER: Record<PunchType, PunchType[]> = {
  ENTRADA: ["ALMUERZO_INICIO", "SALIDA"],
  ALMUERZO_INICIO: ["ALMUERZO_FIN"],
  ALMUERZO_FIN: ["ALMUERZO_INICIO", "SALIDA"],
  SALIDA: ["ENTRADA"],
};

/** Al terminar un descanso guardado sin conexion, se suma a los minutos de descanso. */
function addQueuedBreak(status: TodayTimeStatus, punch: { type: PunchType; occurredAt: string }) {
  if (punch.type === "ENTRADA") {
    return { openSessionBreakMinutes: 0 };
  }
  if (punch.type !== "ALMUERZO_FIN" || !status.openLunchAt) {
    return {};
  }
  const minutes = (new Date(punch.occurredAt).getTime() - new Date(status.openLunchAt).getTime()) / 60000;
  return {
    closedBreakMinutes: status.closedBreakMinutes + Math.round(minutes),
    openSessionBreakMinutes: status.openSessionBreakMinutes + minutes,
  };
}

function applyQueuedPunches(status: TodayTimeStatus, queued: { type: PunchType; occurredAt: string }[]): TodayTimeStatus {
  let result = status;
  for (const punch of queued) {
    result = {
      ...result,
      lastPunchType: punch.type,
      validNextTypes: NEXT_AFTER[punch.type],
      openEntradaAt: punch.type === "ENTRADA" ? punch.occurredAt : punch.type === "SALIDA" ? null : result.openEntradaAt,
      openLunchAt: punch.type === "ALMUERZO_INICIO" ? punch.occurredAt : null,
      ...addQueuedBreak(result, punch),
    };
  }
  return result;
}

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

function formatClock(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** Hora "HH:mm" de hoy (hora del celular) como Date. */
function todayAt(hhmm: string): Date {
  const date = new Date();
  const [hours, minutes] = hhmm.split(":").map(Number);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

export interface BreakInfo {
  /** Cuanto lleva el descanso actual (HH:MM:SS). */
  elapsedLabel: string;
  /** Hora a la que tiene que volver a marcar. */
  returnAtLabel: string;
  /** Lo que falta para volver, o cuanto se paso (HH:MM:SS). */
  remainingLabel: string;
  isOverdue: boolean;
  allowedMinutes: number;
}

/** Descanso en curso: cuanto lleva, a que hora vuelve y si ya se paso. El
 * tiempo permitido es por dia: si ya tomo otro descanso hoy, se descuenta. */
function getBreakInfo(status: TodayTimeStatus, shiftState: ShiftState): BreakInfo | null {
  if (shiftState !== "onBreak" || !status.openLunchAt) {
    return null;
  }
  const startedAt = new Date(status.openLunchAt).getTime();
  const allowedMs = Math.max(0, status.breakMinutesAllowed - status.closedBreakMinutes) * 60000;
  const returnAt = startedAt + allowedMs;
  const now = Date.now();
  return {
    elapsedLabel: formatElapsed(now - startedAt),
    returnAtLabel: formatClock(new Date(returnAt)),
    remainingLabel: formatElapsed(Math.abs(returnAt - now)),
    isOverdue: now > returnAt,
    allowedMinutes: status.breakMinutesAllowed,
  };
}

export type NextMoveKind = "ENTRADA" | "ALMUERZO_INICIO" | "SALIDA";

export interface NextMove {
  kind: NextMoveKind;
  /** "12:00" o "06:30 – 07:30" (ventana de la empresa). */
  timeLabel: string;
  /** Minutos que faltan (positivo) o que ya pasaron (negativo) desde la hora indicada. */
  minutesUntil: number | null;
}

/** Que le toca marcar despues y a que hora: entrada (si no marco hoy),
 * salida a almorzar (si todavia no tomo descanso) o salida. */
function getNextMove(status: TodayTimeStatus, shiftState: ShiftState): NextMove | null {
  const minutesUntil = (hhmm: string) => Math.round((todayAt(hhmm).getTime() - Date.now()) / 60000);
  if (shiftState === "idle") {
    if (status.lastPunchType === "SALIDA") {
      return null;
    }
    if (status.scheduledStartTime) {
      return { kind: "ENTRADA", timeLabel: status.scheduledStartTime, minutesUntil: minutesUntil(status.scheduledStartTime) };
    }
    return {
      kind: "ENTRADA",
      timeLabel: `${status.morningWindowStart} – ${status.morningWindowEnd}`,
      minutesUntil: minutesUntil(status.morningWindowEnd),
    };
  }
  if (shiftState === "working") {
    const hasTakenBreak = status.closedBreakMinutes > 0 || status.lastPunchType === "ALMUERZO_FIN";
    if (!hasTakenBreak) {
      return { kind: "ALMUERZO_INICIO", timeLabel: status.lunchStartTime, minutesUntil: minutesUntil(status.lunchStartTime) };
    }
    if (status.scheduledEndTime) {
      return { kind: "SALIDA", timeLabel: status.scheduledEndTime, minutesUntil: minutesUntil(status.scheduledEndTime) };
    }
    return {
      kind: "SALIDA",
      timeLabel: `${status.afternoonWindowStart} – ${status.afternoonWindowEnd}`,
      minutesUntil: minutesUntil(status.afternoonWindowStart),
    };
  }
  return null;
}

/** Estado de marcacion de hoy + accion de marcar — logica compartida entre
 * MyHoursPage (con las tarjetas de horas semana/mes debajo) y la pantalla
 * "Hoy" (con las actividades del dia debajo). Cada pantalla llama este hook
 * una sola vez y le pasa el resultado a <ShiftPunchCard />, que solo
 * presenta -- asi ninguna de las dos pide el estado dos veces. */
export function useShiftPunch() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();
  const userId = user?.id;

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
  // Tipo de marcacion que espera la foto que se esta tomando (ENTRADA o SALIDA).
  const photoPunchTypeRef = useRef<PunchType>("ENTRADA");
  const [photoPunchType, setPhotoPunchType] = useState<PunchType>("ENTRADA");
  // Modal de camara (webcam) para computadores -- ver handleEntradaButtonClick.
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  // Ultimo estado que dio el servidor: si se cae, la pantalla sigue con este
  // (mas lo que se marco sin conexion) en vez de quedarse sin nada.
  const lastServerStatusRef = useRef<TodayTimeStatus | null>(null);

  const loadStatus = useCallback(async () => {
    const queuedPunches = async () =>
      userId
        ? (await listOutbox(userId))
            .filter((item) => item.kind === "punch")
            .map((item) => item.meta as { type: PunchType; occurredAt: string })
        : [];
    try {
      const response = await apiClient.get<TodayTimeStatus>("/time-entries/today/mine");
      lastServerStatusRef.current = response.data;
      // Marcaciones guardadas sin enviar se reflejan encima del estado del servidor.
      setStatus(applyQueuedPunches(response.data, await queuedPunches()));
      setLoadError(null);
    } catch (error) {
      if (isServerUnavailable(error) && lastServerStatusRef.current) {
        setStatus(applyQueuedPunches(lastServerStatusRef.current, await queuedPunches()));
        setLoadError(null);
        return;
      }
      setStatus(null);
      setLoadError(translateApiError(t, error));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Cuando se envia (o descarta) algo de la cola, el estado se vuelve a calcular.
  useEffect(() => subscribeOutbox(() => void loadStatus()), [loadStatus]);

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

  function startPhotoPunch(type: PunchType) {
    photoPunchTypeRef.current = type;
    setPhotoPunchType(type);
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

  function handleEntradaButtonClick() {
    startPhotoPunch("ENTRADA");
  }

  function handleSalidaButtonClick() {
    startPhotoPunch("SALIDA");
  }

  function handleCameraCaptured(file: File) {
    setIsCameraOpen(false);
    void handlePunch(photoPunchTypeRef.current, file);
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
    await handlePunch(photoPunchTypeRef.current, file);
  }

  async function handlePunch(type: PunchType, photo?: File) {
    setPunchError(null);
    setIsPunching(type);
    try {
      if (!userId) {
        return;
      }
      // Id unico + hora real: si no hay conexion queda guardada con la hora en
      // que se marco, y el servidor no la duplica si el envio se repite.
      const clientEventId = crypto.randomUUID();
      const occurredAt = new Date().toISOString();
      const base = {
        id: clientEventId,
        userId,
        kind: "punch" as const,
        label: t(`offline.label.${type}`, { ns: "common" }),
        method: "post" as const,
        url: "/time-entries",
        meta: { type, occurredAt },
      };
      // Toda marcacion lleva la ubicacion (mejor esfuerzo). Entrada y salida
      // ademas llevan foto; el descanso solo la ubicacion (menos fotos).
      const position = await getCurrentPositionSafely();
      const location: Record<string, string> = position
        ? { latitude: String(position.coords.latitude), longitude: String(position.coords.longitude) }
        : {};
      if (photo) {
        const fields: Record<string, string> = { type, clientEventId, occurredAt, ...location };
        await sendOrQueue({ ...base, fields, files: [{ name: "photo", file: photo }] });
      } else {
        await sendOrQueue({ ...base, json: { type, clientEventId, occurredAt, ...location } });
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
      ? formatElapsed(Date.now() - new Date(status.openEntradaAt).getTime() - (status.openSessionBreakMinutes ?? 0) * 60000)
      : null;
  const withinSchedule = status ? isWithinSchedule(status.scheduledStartTime, status.scheduledEndTime) : null;
  // Servidor viejo (recien desplegado el cliente) todavia sin estos datos: no se muestra nada extra.
  const hasBreakData = typeof status?.breakMinutesAllowed === "number" && typeof status?.lunchStartTime === "string";
  const breakInfo = status && hasBreakData ? getBreakInfo(status, shiftState) : null;
  const nextMove = status && hasBreakData ? getNextMove(status, shiftState) : null;

  return {
    status,
    loadError,
    isPunching,
    punchError,
    shiftState,
    elapsedLabel,
    withinSchedule,
    breakInfo,
    nextMove,
    entradaPhotoInputRef,
    handleEntradaButtonClick,
    handleSalidaButtonClick,
    handleEntradaPhotoSelected,
    isCameraOpen,
    photoPunchType,
    handleCameraCaptured,
    closeCamera,
    handleCameraFallbackToFile,
    handlePunch,
    reload: loadStatus,
  };
}

export type ShiftPunch = ReturnType<typeof useShiftPunch>;
