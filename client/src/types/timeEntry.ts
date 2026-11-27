export const PUNCH_TYPES = ["ENTRADA", "ALMUERZO_INICIO", "ALMUERZO_FIN", "SALIDA"] as const;
export type PunchType = (typeof PUNCH_TYPES)[number];

export const TIME_ENTRY_SOURCES = ["MANUAL", "AUTO_GEOFENCE"] as const;
export type TimeEntrySource = (typeof TIME_ENTRY_SOURCES)[number];

export interface TimeEntry {
  id: string;
  userId: string;
  activityId: string | null;
  type: PunchType;
  timestamp: string;
  latitude: number | null;
  longitude: number | null;
  /** Foto tomada al marcar ENTRADA (control anti-fraude) -- null para el
   * resto de los tipos de marcacion y para filas de antes de este cambio. */
  photoUrl: string | null;
  photoPublicId: string | null;
  source: TimeEntrySource;
  originalTimestamp: string | null;
  editedById: string | null;
  editedBy: { id: string; name: string } | null;
  editedAt: string | null;
  editReason: string | null;
  createdAt: string;
  user: { id: string; name: string };
  activity: { id: string; title: string; projectId: string } | null;
}

export interface ProximityLogReference {
  id: string;
  detectedAt: string;
  distanceMeters: number;
}

/** Detalle de un dia dentro de un rango (hoja de horas): ver DaySummary en el servidor. */
export interface DaySummary {
  date: string;
  totalMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  // Descanso (almuerzo) de ese dia; no esta dentro de totalMinutes.
  lunchMinutes: number;
  hasOpenEntry: boolean;
  /** Jornada abierta de hoy: lo trabajado hasta ahora y cuanto de eso es extra (solo para mostrar). */
  liveMinutes?: number;
  liveOvertimeMinutes?: number;
  entries: TimeEntry[];
}

export interface UserDaySummary {
  user: { id: string; name: string };
  entries: TimeEntry[];
  byDay: DaySummary[];
  /** Neto: ya descuenta el tiempo de almuerzo de cada sesion. */
  totalMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  lunchMinutes: number;
  hasOpenEntry: boolean;
  hasOpenLunch: boolean;
  /** Referencia informativa ("estuvo cerca de la oficina a esta hora"), no una marcacion real. */
  unmatchedProximityLogs: ProximityLogReference[];
}

/** Forma de GET /time-entries/today/mine — estado en vivo del dia de hoy. */
export interface TodayTimeStatus {
  lastPunchType: PunchType | null;
  validNextTypes: PunchType[];
  workedMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  lunchMinutes: number;
  earningsEstimate: number | null;
  /** ISO de la ENTRADA de la sesion abierta, null si no hay ninguna -- para
   * armar un cronometro en vivo del lado del cliente. */
  openEntradaAt: string | null;
  /** ISO del inicio del descanso en curso, null si no esta en descanso. */
  openLunchAt: string | null;
  /** Minutos de descanso ya cerrados hoy (sin el que esta en curso). */
  closedBreakMinutes: number;
  /** Descanso ya cerrado dentro de la jornada abierta (se descuenta del cronometro). */
  openSessionBreakMinutes: number;
  /** Minutos de descanso permitidos por dia y hora de salida a almorzar (Configuracion). */
  breakMinutesAllowed: number;
  lunchStartTime: string;
  /** Ventanas de la empresa (para quien no tiene horario propio). */
  morningWindowStart: string;
  morningWindowEnd: string;
  afternoonWindowStart: string;
  afternoonWindowEnd: string;
  /** Horario configurado (HH:mm), null si el trabajador no tiene uno cargado. */
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
}
