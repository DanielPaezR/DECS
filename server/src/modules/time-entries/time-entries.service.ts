import { Prisma, PunchType, Role, TimeEntrySource } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { PUNCH_PHOTOS_FOLDER, deleteImage, uploadImage } from "../../config/storage";
import * as settingsService from "../settings/settings.service";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import {
  arubaDateKey,
  arubaDayRangeUtc,
  arubaStartOfTodayUtc,
  currentArubaMinutes,
  haversineDistanceMeters,
  parseMinutesSinceMidnight,
} from "../../utils/geo";
import type {
  AutoCheckInput,
  CreateManualTimeEntryInput,
  CreateTimeEntryInput,
  SummaryQuery,
  UpdateTimeEntryInput,
} from "./time-entries.validators";

type AuthUser = { id: string; role: Role };
type LastEntry = { type: PunchType } | null;

// Ver comentario equivalente en activities.service.ts: ensureActivityAccessible
// no tiene authorize() a nivel de ruta, asi que el chequeo de rol tiene que
// ser explicito aca para no dejar pasar por descarte a un rol nuevo.
const MANAGERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];

// Todos los roles que pueden marcar horario (ver canPunchTimeClock en el
// cliente, mismo criterio: todos menos Gerente). Compartido por el endpoint
// /summary, la carga manual y el informe de horas.
export const PUNCHING_ROLES: Role[] = [Role.ADMINISTRADOR, Role.SUPERVISOR, Role.TRABAJADOR_CAMPO, Role.MERCADERISTA];

const timeEntryInclude = {
  user: { select: { id: true, name: true } },
  activity: { select: { id: true, title: true, projectId: true } },
  editedBy: { select: { id: true, name: true } },
} as const;

type TimeEntryWithRelations = Prisma.TimeEntryGetPayload<{ include: typeof timeEntryInclude }>;

function dateRangeWhere(filters: { from?: Date; to?: Date }) {
  if (!filters.from && !filters.to) {
    return {};
  }
  return {
    timestamp: {
      ...(filters.from ? { gte: filters.from } : {}),
      ...(filters.to ? { lte: filters.to } : {}),
    },
  };
}

async function ensureActivityAccessible(user: AuthUser, activityId: string) {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    include: { assignments: true },
  });

  if (!activity) {
    throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Actividad no encontrada");
  }

  if (user.role === Role.TRABAJADOR_CAMPO) {
    const isAssigned = activity.assignments.some((a) => a.userId === user.id);
    if (!isAssigned) {
      throw ApiError.forbidden(ErrorCode.ACTIVITY_NOT_ASSIGNED, "No tienes esta actividad asignada");
    }
  } else if (!MANAGERS.includes(user.role)) {
    throw ApiError.forbidden();
  }
}

// Acotado al dia actual en hora de Aruba (mismo criterio que getTodayStatus)
// a proposito: si no se acota, una ENTRADA vieja sin SALIDA (olvidada, o
// data de pruebas) deja al usuario bloqueado para marcar ENTRADA para
// siempre, todos los dias futuros. Un dia nuevo siempre puede empezar de
// cero — la sesion vieja sin cerrar simplemente queda fuera de rango y se
// ignora (walkClosedSessions ya trata una sesion abierta como "no contada",
// no corrompe ningun total).
function getLastEntry(userId: string, at: Date = new Date()): Promise<LastEntry> {
  // Dia (Aruba) de `at`: hoy para una marcacion normal, o el dia en que se
  // hizo una marcacion guardada sin conexion.
  const { start, end } = arubaDayRangeUtc(arubaDateKey(at));
  return prisma.timeEntry.findFirst({
    where: { userId, timestamp: { gte: start, lt: end, lte: at } },
    orderBy: { timestamp: "desc" },
    select: { type: true },
  });
}

// Una marcacion hecha sin conexion se acepta hasta 7 dias despues; mas viejo
// se corrige desde la hoja de horas (la edita el administrador).
const OFFLINE_PUNCH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Tolerancia por relojes de celular levemente adelantados.
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Secuencia de 4 estados (ver ultimo tipo marcado):
 *   sin marcacion abierta (o ultimo SALIDA) -> solo ENTRADA
 *   ultimo ENTRADA                          -> ALMUERZO_INICIO o SALIDA
 *   ultimo ALMUERZO_INICIO                  -> solo ALMUERZO_FIN
 *   ultimo ALMUERZO_FIN                     -> ALMUERZO_INICIO (otro descanso) o SALIDA
 * Es la unica fuente de verdad para esto — la usan tanto el marcado manual
 * (createTimeEntry) como getTodayStatus (para decidir que botones mostrar) y
 * el automatico por geocerca (autoCheck, que ya no marca ENTRADA/SALIDA pero
 * comparte el mismo tipo LastEntry).
 */
function isValidPunchSequence(lastEntry: LastEntry, type: PunchType): boolean {
  const last = lastEntry?.type ?? null;
  switch (type) {
    case PunchType.ENTRADA:
      return last === null || last === PunchType.SALIDA;
    case PunchType.ALMUERZO_INICIO:
      return last === PunchType.ENTRADA || last === PunchType.ALMUERZO_FIN;
    case PunchType.ALMUERZO_FIN:
      return last === PunchType.ALMUERZO_INICIO;
    case PunchType.SALIDA:
      return last === PunchType.ENTRADA || last === PunchType.ALMUERZO_FIN;
    default:
      return false;
  }
}

const ALL_PUNCH_TYPES: PunchType[] = [
  PunchType.ENTRADA,
  PunchType.ALMUERZO_INICIO,
  PunchType.ALMUERZO_FIN,
  PunchType.SALIDA,
];

export async function createTimeEntry(user: AuthUser, input: CreateTimeEntryInput, photo?: Express.Multer.File) {
  // Reenvio de una marcacion ya guardada (se perdio la respuesta, o el celular
  // reintento): devuelve la misma, no crea otra.
  if (input.clientEventId) {
    const existing = await prisma.timeEntry.findUnique({
      where: { clientEventId: input.clientEventId },
      include: timeEntryInclude,
    });
    if (existing && existing.userId === user.id) {
      return existing;
    }
  }

  const now = new Date();
  const occurredAt = input.occurredAt ?? now;
  if (input.occurredAt) {
    if (occurredAt.getTime() > now.getTime() + CLOCK_SKEW_TOLERANCE_MS) {
      throw ApiError.badRequest(ErrorCode.PUNCH_IN_FUTURE, "La hora de la marcación está en el futuro");
    }
    if (now.getTime() - occurredAt.getTime() > OFFLINE_PUNCH_MAX_AGE_MS) {
      throw ApiError.badRequest(
        ErrorCode.PUNCH_TOO_OLD,
        "La marcación es de hace más de 7 días: pide que la agreguen desde la hoja de horas",
      );
    }
  }
  const timestamp = occurredAt.getTime() > now.getTime() ? now : occurredAt;
  const isOffline = Boolean(input.occurredAt) && now.getTime() - timestamp.getTime() > 60 * 1000;

  if (input.activityId) {
    await ensureActivityAccessible(user, input.activityId);
  }

  // Control anti-fraude: ENTRADA y SALIDA exigen una foto tomada en el momento
  // (el jefe puede revisar despues donde y con que evidencia se marco, y asi
  // contrastar la hora de salida). Bloqueante
  // a proposito, no "mejor esfuerzo" -- una foto opcional se podria omitir
  // siempre (camara denegada, sin permiso, etc.) y el control dejaria de
  // servir para lo que se penso. El almuerzo no la pide. Chequeo ANTES de tocar la secuencia: sin foto, ni vale la pena
  // evaluar si la ENTRADA seria valida.
  if ((input.type === PunchType.ENTRADA || input.type === PunchType.SALIDA) && !photo) {
    throw ApiError.badRequest(
      ErrorCode.IMAGE_REQUIRED,
      input.type === PunchType.SALIDA ? "Falta la foto para marcar tu salida" : "Falta la foto para marcar tu entrada",
    );
  }

  // Una marcacion sin conexion no puede quedar ANTES de otra ya registrada
  // (se enviaron fuera de orden): la secuencia no se podria validar.
  if (isOffline) {
    const later = await prisma.timeEntry.findFirst({
      where: { userId: user.id, timestamp: { gt: timestamp } },
      select: { id: true },
    });
    if (later) {
      throw ApiError.conflict(ErrorCode.PUNCH_OUT_OF_ORDER, "Ya hay marcaciones posteriores a esta hora");
    }
  }

  const lastEntry = await getLastEntry(user.id, timestamp);

  if (!isValidPunchSequence(lastEntry, input.type)) {
    const last = lastEntry?.type ?? null;
    if (input.type === PunchType.ENTRADA) {
      throw ApiError.conflict(ErrorCode.OPEN_ENTRY_EXISTS, "Ya tienes una entrada registrada sin una salida previa");
    }
    if (input.type === PunchType.ALMUERZO_INICIO) {
      if (last === PunchType.ALMUERZO_INICIO) {
        throw ApiError.conflict(ErrorCode.ALREADY_ON_LUNCH, "Ya estás en tu almuerzo");
      }
      throw ApiError.conflict(ErrorCode.NO_OPEN_ENTRY_FOR_LUNCH, "No tienes una entrada abierta para marcar almuerzo");
    }
    if (input.type === PunchType.ALMUERZO_FIN) {
      throw ApiError.conflict(ErrorCode.NO_OPEN_LUNCH, "No tienes un almuerzo abierto para finalizar");
    }
    // SALIDA
    if (last === PunchType.ALMUERZO_INICIO) {
      throw ApiError.conflict(ErrorCode.CANNOT_EXIT_DURING_LUNCH, "Debes finalizar tu almuerzo antes de marcar salida");
    }
    throw ApiError.conflict(ErrorCode.NO_OPEN_ENTRY, "No tienes una entrada abierta para registrar una salida");
  }

  // Se sube DESPUES de validar la secuencia: si la ENTRADA no es valida (ej.
  // ya hay una abierta) no tiene sentido gastar una subida a Cloudinary que
  // de todas formas se va a descartar.
  const uploadedPhoto = photo
    ? await uploadImage(photo.buffer, { folder: PUNCH_PHOTOS_FOLDER, resourceType: "image" })
    : null;

  // La marcacion tambien es un punto de la ruta del dia (con su hora real,
  // aunque se haya guardado sin conexion).
  if (input.latitude !== undefined && input.longitude !== undefined) {
    await prisma.locationHistory.create({
      data: { userId: user.id, latitude: input.latitude, longitude: input.longitude, recordedAt: timestamp, source: input.type },
    });
  }

  return prisma.timeEntry.create({
    data: {
      userId: user.id,
      activityId: input.activityId,
      type: input.type,
      photoUrl: uploadedPhoto?.url,
      photoPublicId: uploadedPhoto?.publicId,
      latitude: input.latitude,
      longitude: input.longitude,
      timestamp,
      clientEventId: input.clientEventId,
      recordedOffline: isOffline,
    },
    include: timeEntryInclude,
  });
}

export interface AutoCheckResult {
  logged: boolean;
  distanceMeters: number | null;
}

// Ruta del dia: cada accion del trabajador (marcar, actividad, evidencia,
// material) deja un punto SIEMPRE. Los chequeos periodicos con la app abierta
// dejan como mucho uno cada 2 minutos, y solo durante la jornada (entre
// ENTRADA y SALIDA): fuera de su horario de trabajo no se guarda su recorrido.
const LOCATION_HISTORY_THROTTLE_MS = 2 * 60 * 1000;

async function hasOpenShiftToday(userId: string): Promise<boolean> {
  const { start } = arubaDayRangeUtc(arubaDateKey(new Date()));
  const last = await prisma.timeEntry.findFirst({
    where: { userId, timestamp: { gte: start, lte: new Date() } },
    orderBy: { timestamp: "desc" },
    select: { type: true },
  });
  return last !== null && last.type !== PunchType.SALIDA;
}

async function recordLocationHistory(
  userId: string,
  latitude: number,
  longitude: number,
  source?: string,
  label?: string,
  occurredAt?: Date,
): Promise<void> {
  if (!source) {
    if (!(await hasOpenShiftToday(userId))) {
      return;
    }
    const latest = await prisma.locationHistory.findFirst({
      where: { userId },
      orderBy: { recordedAt: "desc" },
      select: { recordedAt: true },
    });
    if (latest && Date.now() - latest.recordedAt.getTime() < LOCATION_HISTORY_THROTTLE_MS) {
      return;
    }
  }
  // Hora real si llego tarde (sin señal), nunca en el futuro ni de hace mas de 7 dias.
  const now = Date.now();
  const recordedAt =
    occurredAt && occurredAt.getTime() <= now && now - occurredAt.getTime() <= OFFLINE_PUNCH_MAX_AGE_MS ? occurredAt : new Date(now);
  await prisma.locationHistory.create({ data: { userId, latitude, longitude, source, label, recordedAt } });
}

/**
 * Ya NO marca ENTRADA/SALIDA — el marcado real es siempre una accion manual
 * del trabajador (ver createTimeEntry). Este endpoint corre en segundo plano
 * y hace tres cosas: (1) actualiza la ultima ubicacion conocida del usuario,
 * para que el mapa de ubicaciones no tenga que pedir geolocalizacion aparte,
 * (2) guarda un LocationHistory con throttle (ver mas arriba) para el
 * historial real de ubicaciones — separado a proposito de
 * GeofenceProximityLog, que sigue siendo especifico para la referencia de
 * "olvido marcar", y (3) si el trabajador esta dentro del radio configurado
 * de la oficina, guarda ese GeofenceProximityLog de referencia ("estuvo
 * cerca a esta hora") que un manager puede usar despues para detectar un
 * olvido de marcado. Silencioso por diseno: nunca lanza error, para que el
 * cliente pueda llamarlo sin manejar casos de fallo.
 */
export async function autoCheck(user: AuthUser, input: AutoCheckInput): Promise<AutoCheckResult> {
  await prisma.user.update({
    where: { id: user.id },
    data: {
      lastKnownLatitude: input.latitude,
      lastKnownLongitude: input.longitude,
      lastLocationAt: new Date(),
    },
  });

  await recordLocationHistory(user.id, input.latitude, input.longitude, input.source, input.label, input.occurredAt);

  const settings = await settingsService.getSettings();
  if (settings.officeLatitude === null || settings.officeLongitude === null) {
    return { logged: false, distanceMeters: null };
  }

  const distance = haversineDistanceMeters(
    input.latitude,
    input.longitude,
    settings.officeLatitude,
    settings.officeLongitude,
  );
  if (distance > settings.officeRadiusMeters) {
    return { logged: false, distanceMeters: distance };
  }

  await prisma.geofenceProximityLog.create({
    data: {
      userId: user.id,
      latitude: input.latitude,
      longitude: input.longitude,
      distanceMeters: distance,
    },
  });

  return { logged: true, distanceMeters: distance };
}

export async function listMine(userId: string, filters: { from?: Date; to?: Date }) {
  return prisma.timeEntry.findMany({
    where: { userId, ...dateRangeWhere(filters) },
    include: timeEntryInclude,
    orderBy: { timestamp: "desc" },
  });
}

export async function listForManagers(filters: { userId?: string; from?: Date; to?: Date }) {
  return prisma.timeEntry.findMany({
    where: {
      ...(filters.userId ? { userId: filters.userId } : {}),
      ...dateRangeWhere(filters),
    },
    include: timeEntryInclude,
    orderBy: { timestamp: "desc" },
  });
}

export interface ProximityLogReference {
  id: string;
  detectedAt: Date;
  distanceMeters: number;
}

/** Detalle de un dia calendario de Aruba dentro de un rango (hoja de horas). */
export interface DaySummary {
  date: string;
  totalMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  // Descanso (almuerzo) de las sesiones cerradas de ese dia; NO esta dentro
  // de totalMinutes (el almuerzo nunca cuenta como trabajado).
  lunchMinutes: number;
  // Hay una sesion de ese dia todavia sin SALIDA (no suma a totalMinutes).
  hasOpenEntry: boolean;
  // Jornada abierta de hoy: lo trabajado hasta ahora (solo para mostrar en la
  // hoja de horas; la nomina y los totales siguen contando solo jornadas
  // cerradas). 0 si no hay una jornada abierta reciente.
  liveMinutes: number;
  liveOvertimeMinutes: number;
  // Marcaciones de ese dia (una sesion que cruza medianoche va entera al dia
  // en que empezo, igual que las horas).
  entries: TimeEntryWithRelations[];
}

export interface UserDaySummary {
  user: { id: string; name: string };
  entries: TimeEntryWithRelations[];
  byDay: DaySummary[];
  // Neto: (SALIDA - ENTRADA) menos el tiempo de almuerzo de cada sesion, no
  // el bruto — el almuerzo nunca cuenta como trabajado.
  totalMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  lunchMinutes: number;
  hasOpenEntry: boolean;
  hasOpenLunch: boolean;
  // GeofenceProximityLog de este rango que no cae cerca (en el tiempo) de
  // ninguna marcacion real — referencia informativa de "estuvo cerca de la
  // oficina" para cuando el trabajador olvido marcar. Nunca reemplaza ni
  // cuenta como una marcacion.
  unmatchedProximityLogs: ProximityLogReference[];
}

// Una marcacion real dentro de esta ventana de un log de proximidad se
// considera "el mismo evento" (el trabajador tardo unos minutos en abrir la
// app y marcar despues de llegar) — el log deja de mostrarse como referencia.
const PROXIMITY_REFERENCE_WINDOW_MINUTES = 30;

function isNearAnyEntry(detectedAt: Date, entries: { timestamp: Date }[]): boolean {
  const windowMs = PROXIMITY_REFERENCE_WINDOW_MINUTES * 60 * 1000;
  return entries.some((entry) => Math.abs(entry.timestamp.getTime() - detectedAt.getTime()) <= windowMs);
}

/**
 * Camina las marcaciones de un dia/rango en orden y devuelve los acumulados
 * de sesiones YA CERRADAS (una SALIDA cierra la ENTRADA correspondiente,
 * restando cualquier almuerzo tomado en esa sesion). No cuenta nada de una
 * sesion que siga abierta al final del rango — eso es responsabilidad de
 * quien llama (getSummary la deja fuera del total; getTodayStatus la suma
 * en vivo usando la hora actual). Compartido por los dos para no repetir la
 * misma logica de emparejar ENTRADA/ALMUERZO_INICIO/ALMUERZO_FIN/SALIDA.
 */
export interface WorkedInterval {
  start: Date;
  end: Date;
}

export function walkClosedSessions(entries: { type: PunchType; timestamp: Date }[]): {
  netMinutes: number;
  lunchMinutes: number;
  openEntradaAt: Date | null;
  openLunchAt: Date | null;
  sessionLunchMinutesSoFar: number;
  // Inicio del tramo de trabajo que sigue acumulandose ahora mismo dentro de
  // una sesion abierta (desde la ENTRADA, o desde el ultimo ALMUERZO_FIN si
  // ya hubo un almuerzo) -- null si no hay sesion abierta o si esta en
  // almuerzo ahora mismo. Lo usa getTodayStatus para clasificar el tramo en
  // vivo por horario (ver classifyDayMinutes).
  liveIntervalStart: Date | null;
  // Minutos netos de cada sesion cerrada, agrupados por el dia calendario de
  // Aruba en que abrio (ENTRADA) esa sesion — una sesion que cruza medianoche
  // pertenece integra al dia en que empezo. Lo que se hace con esto (aplicar
  // standardDailyMinutes por dia, ver getSummary) es responsabilidad de quien
  // llama, igual que netMinutes/lunchMinutes ya lo eran.
  netMinutesByDay: Map<string, number>;
  // Mismo agrupamiento que netMinutesByDay, pero como los tramos de trabajo
  // reales (entrada->almuerzo, almuerzo->salida, etc.) en vez de un solo
  // numero -- lo necesita classifyDayMinutes para comparar cada tramo contra
  // el horario configurado del trabajador (scheduledStartTime/EndTime) y
  // decidir cuanto de ESE tramo cae adentro/afuera. La suma de duraciones de
  // estos tramos para un dia es exactamente igual a netMinutesByDay de ese
  // mismo dia -- misma fuente, dos formas de mirarla.
  workedIntervalsByDay: Map<string, WorkedInterval[]>;
  // Tramos ya terminados de la sesion abierta (antes de un almuerzo): con
  // liveIntervalStart -> ahora arman lo trabajado hasta el momento.
  openSessionIntervals: WorkedInterval[];
} {
  let openEntradaAt: Date | null = null;
  let openLunchAt: Date | null = null;
  let sessionLunchMinutes = 0;
  let netMinutes = 0;
  let lunchMinutes = 0;
  const netMinutesByDay = new Map<string, number>();
  const workedIntervalsByDay = new Map<string, WorkedInterval[]>();

  // Tramos del intervalo actual dentro de la sesion abierta -- se van
  // acumulando y solo se "confirman" (se agregan a workedIntervalsByDay) si
  // la sesion termina cerrandose con una SALIDA, igual criterio que
  // netMinutesByDay: una sesion que nunca cierra no aporta nada a ninguno de
  // los dos, mas alla de exponerse por separado via openEntradaAt.
  let pendingIntervals: WorkedInterval[] = [];
  let currentIntervalStart: Date | null = null;

  for (const entry of entries) {
    if (entry.type === PunchType.ENTRADA) {
      openEntradaAt = entry.timestamp;
      currentIntervalStart = entry.timestamp;
      pendingIntervals = [];
      sessionLunchMinutes = 0;
    } else if (entry.type === PunchType.ALMUERZO_INICIO && openEntradaAt) {
      openLunchAt = entry.timestamp;
      if (currentIntervalStart) {
        pendingIntervals.push({ start: currentIntervalStart, end: entry.timestamp });
        currentIntervalStart = null;
      }
    } else if (entry.type === PunchType.ALMUERZO_FIN && openLunchAt) {
      const minutes = (entry.timestamp.getTime() - openLunchAt.getTime()) / 60000;
      sessionLunchMinutes += minutes;
      lunchMinutes += minutes;
      openLunchAt = null;
      currentIntervalStart = entry.timestamp;
    } else if (entry.type === PunchType.SALIDA && openEntradaAt) {
      if (currentIntervalStart) {
        pendingIntervals.push({ start: currentIntervalStart, end: entry.timestamp });
        currentIntervalStart = null;
      }
      const grossMinutes = (entry.timestamp.getTime() - openEntradaAt.getTime()) / 60000;
      const sessionNetMinutes = Math.max(0, grossMinutes - sessionLunchMinutes);
      netMinutes += sessionNetMinutes;
      const dayKey = arubaDateKey(openEntradaAt);
      netMinutesByDay.set(dayKey, (netMinutesByDay.get(dayKey) ?? 0) + sessionNetMinutes);
      const dayIntervals = workedIntervalsByDay.get(dayKey) ?? [];
      dayIntervals.push(...pendingIntervals);
      workedIntervalsByDay.set(dayKey, dayIntervals);
      openEntradaAt = null;
      pendingIntervals = [];
      sessionLunchMinutes = 0;
    }
  }

  return {
    netMinutes,
    lunchMinutes,
    openEntradaAt,
    openLunchAt,
    sessionLunchMinutesSoFar: sessionLunchMinutes,
    liveIntervalStart: openLunchAt ? null : currentIntervalStart,
    openSessionIntervals: openEntradaAt ? pendingIntervals : [],
    netMinutesByDay,
    workedIntervalsByDay,
  };
}

/**
 * Clasifica los minutos trabajados de un dia calendario en normales/extra.
 *
 * Con horario configurado (scheduledMinutes, ya convertido a minutos desde
 * medianoche hora de Aruba): compara CADA tramo de trabajo real de ese dia
 * contra la ventana [start, end] del horario -- lo que cae adentro es
 * normal, lo que cae antes del inicio o despues del fin es extra, sin
 * importar cuantas horas sume el dia en total. Por construccion,
 * normalMinutes + overtimeMinutes siempre da exactamente la suma de
 * duraciones de "intervals" (invariante que cubren los tests).
 *
 * Sin horario configurado: se mantiene el umbral plano de
 * standardDailyMinutes (comportamiento identico al que ya existia antes de
 * este cambio) -- respaldo para cualquier rol/trabajador que todavia no
 * tenga un horario cargado.
 *
 * No soporta horarios que crucen medianoche (end &lt; start): un tramo cuyo
 * fin cae "antes" que su inicio en minutos-desde-medianoche (cruzo
 * medianoche de verdad) se topa a fin de dia en vez de dar un numero
 * negativo -- caso no soportado, confirmado que no aplica en este negocio.
 */
export function classifyDayMinutes(
  dayNetMinutes: number,
  intervals: WorkedInterval[],
  scheduledMinutes: { start: number; end: number } | null,
  standardDailyMinutes: number,
): { normalMinutes: number; overtimeMinutes: number } {
  if (!scheduledMinutes) {
    return {
      normalMinutes: Math.min(dayNetMinutes, standardDailyMinutes),
      overtimeMinutes: Math.max(0, dayNetMinutes - standardDailyMinutes),
    };
  }

  let normalMinutes = 0;
  let overtimeMinutes = 0;
  for (const interval of intervals) {
    const startMin = currentArubaMinutes(interval.start);
    const endMin = Math.max(startMin, currentArubaMinutes(interval.end));
    const overlapStart = Math.max(startMin, scheduledMinutes.start);
    const overlapEnd = Math.min(endMin, scheduledMinutes.end);
    const overlapMinutes = Math.max(0, overlapEnd - overlapStart);
    const totalMinutes = endMin - startMin;
    normalMinutes += overlapMinutes;
    overtimeMinutes += totalMinutes - overlapMinutes;
  }
  return { normalMinutes, overtimeMinutes };
}

/**
 * Horas trabajadas por usuario en un rango: empareja cada ENTRADA con la
 * SALIDA que le sigue, restando el tiempo de almuerzo de cada sesion (ver
 * walkClosedSessions). Una ENTRADA sin SALIDA todavia (hasOpenEntry) no suma
 * a totalMinutes — se muestra aparte para que quien revisa sepa que sigue
 * abierta, en vez de inflar el total silenciosamente en cada consulta. De lo
 * neto, lo que exceda standardDailyMinutes (CompanySettings) cuenta como
 * overtimeMinutes.
 *
 * Tambien adjunta, por usuario, los GeofenceProximityLog del mismo rango que
 * no tienen una marcacion real cerca en el tiempo — referencia para el
 * manager cuando revisa las horas y el trabajador olvido marcar.
 */
/** Agrupa marcaciones (ordenadas por hora) por el dia de Aruba en que abrio su sesion. */
function groupEntriesBySessionDay(entries: TimeEntryWithRelations[]): Map<string, TimeEntryWithRelations[]> {
  const byDay = new Map<string, TimeEntryWithRelations[]>();
  let currentDay: string | null = null;
  for (const entry of entries) {
    if (entry.type === PunchType.ENTRADA || currentDay === null) {
      currentDay = arubaDateKey(entry.timestamp);
    }
    const list = byDay.get(currentDay) ?? [];
    list.push(entry);
    byDay.set(currentDay, list);
  }
  return byDay;
}

// Una jornada abierta hace mas de esto es una salida olvidada: no se cuenta en vivo.
const LIVE_SESSION_MAX_MS = 16 * 60 * 60 * 1000;

/** Lo trabajado hasta ahora en la jornada abierta de un dia (para la hoja de
 * horas en vivo): desde la ENTRADA menos los almuerzos, congelado mientras
 * esta en almuerzo. Tambien cuantos de esos minutos serian extra. */
function liveOpenSession(
  dayWalk: ReturnType<typeof walkClosedSessions>,
  closedDayMinutes: number,
  closedDayIntervals: WorkedInterval[],
  schedule: { start: number; end: number } | null,
  standardDailyMinutes: number,
  closedOvertimeMinutes: number,
): { minutes: number; overtimeMinutes: number } {
  const now = new Date();
  if (!dayWalk.openEntradaAt || now.getTime() - dayWalk.openEntradaAt.getTime() > LIVE_SESSION_MAX_MS) {
    return { minutes: 0, overtimeMinutes: 0 };
  }
  const intervals = [...dayWalk.openSessionIntervals];
  if (dayWalk.liveIntervalStart) {
    intervals.push({ start: dayWalk.liveIntervalStart, end: now });
  }
  const minutes = intervals.reduce((sum, interval) => sum + (interval.end.getTime() - interval.start.getTime()) / 60000, 0);
  const withLive = classifyDayMinutes(
    closedDayMinutes + minutes,
    [...closedDayIntervals, ...intervals],
    schedule,
    standardDailyMinutes,
  );
  return {
    minutes: Math.max(0, Math.round(minutes)),
    overtimeMinutes: Math.max(0, Math.round(withLive.overtimeMinutes - closedOvertimeMinutes)),
  };
}

export async function getSummary(
  filters: SummaryQuery & { roles?: Role[] },
): Promise<UserDaySummary[]> {
  let start: Date;
  let end: Date | undefined;

  if (filters.date) {
    ({ start, end } = arubaDayRangeUtc(filters.date));
  } else if (filters.from || filters.to) {
    start = filters.from ?? new Date(0);
    end = filters.to;
  } else {
    start = arubaStartOfTodayUtc();
    end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  }

  // "roles" es opcional y solo lo pasa el endpoint /time-entries/summary
  // (ver time-entries.controller.ts::summary, consumido por "Mapa del
  // equipo"): sin el, el default sigue siendo SOLO Trabajador de Campo, para
  // no cambiar el comportamiento de los demas llamadores de getSummary
  // (dashboard.service.ts, reports, payroll, auth.service.ts) que nunca
  // pidieron ver Mercaderista/Administrador/Supervisor en sus agregados.
  const userFilter = filters.userId
    ? { userId: filters.userId }
    : { user: { role: { in: filters.roles ?? [Role.TRABAJADOR_CAMPO] } } };

  const [entries, proximityLogs, settings] = await Promise.all([
    prisma.timeEntry.findMany({
      where: { ...userFilter, timestamp: { gte: start, ...(end ? { lt: end } : {}) } },
      include: timeEntryInclude,
      orderBy: [{ userId: "asc" }, { timestamp: "asc" }],
    }),
    prisma.geofenceProximityLog.findMany({
      where: { ...userFilter, detectedAt: { gte: start, ...(end ? { lt: end } : {}) } },
      include: { user: { select: { id: true, name: true } } },
      orderBy: [{ userId: "asc" }, { detectedAt: "asc" }],
    }),
    settingsService.getSettings(),
  ]);

  const byUser = new Map<string, UserDaySummary>();
  function ensureBucket(userId: string, user: { id: string; name: string }): UserDaySummary {
    let bucket = byUser.get(userId);
    if (!bucket) {
      bucket = {
        user,
        entries: [],
        byDay: [],
        totalMinutes: 0,
        normalMinutes: 0,
        overtimeMinutes: 0,
        lunchMinutes: 0,
        hasOpenEntry: false,
        hasOpenLunch: false,
        unmatchedProximityLogs: [],
      };
      byUser.set(userId, bucket);
    }
    return bucket;
  }

  for (const entry of entries) {
    ensureBucket(entry.userId, entry.user).entries.push(entry);
  }

  // Horario por trabajador (ver classifyDayMinutes): una sola consulta batch
  // para todos los usuarios que aparecen en el rango, no una por bucket.
  const userIds = Array.from(byUser.keys());
  const schedules = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, scheduledStartTime: true, scheduledEndTime: true },
      })
    : [];
  const scheduleByUserId = new Map(
    schedules.map((u) => [
      u.id,
      u.scheduledStartTime && u.scheduledEndTime
        ? { start: parseMinutesSinceMidnight(u.scheduledStartTime), end: parseMinutesSinceMidnight(u.scheduledEndTime) }
        : null,
    ]),
  );

  for (const [userId, bucket] of byUser) {
    const { netMinutes, lunchMinutes, openEntradaAt, openLunchAt, netMinutesByDay, workedIntervalsByDay } =
      walkClosedSessions(bucket.entries);
    bucket.totalMinutes = netMinutes;
    bucket.lunchMinutes = lunchMinutes;

    // standardDailyMinutes (sin horario configurado) o el horario del
    // trabajador (con uno configurado) se aplican POR DIA calendario, no
    // sobre el rango completo — sumar todo el rango y recien ahi clasificar
    // de una sola vez arruinaria el resultado en cualquiera de los dos casos
    // (ej. 10 dias de 8h = 4800 min => 4320 min mal contados como extra con
    // el umbral plano; con horario, perderia por completo el detalle de
    // A QUE HORA se trabajo cada dia). Se aplica dia por dia y se suman los
    // normales/extra de cada uno para el total del bucket.
    const schedule = scheduleByUserId.get(userId) ?? null;
    let normalMinutes = 0;
    let overtimeMinutes = 0;
    for (const [dayKey, dayNetMinutes] of netMinutesByDay) {
      const dayIntervals = workedIntervalsByDay.get(dayKey) ?? [];
      const classified = classifyDayMinutes(dayNetMinutes, dayIntervals, schedule, settings.standardDailyMinutes);
      normalMinutes += classified.normalMinutes;
      overtimeMinutes += classified.overtimeMinutes;
    }

    // Mismo calculo pero conservado dia por dia (hoja de horas): incluye
    // tambien los dias con marcaciones que todavia no suman (sesion abierta).
    bucket.byDay = Array.from(groupEntriesBySessionDay(bucket.entries))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, dayEntries]) => {
        const totalMinutes = netMinutesByDay.get(date) ?? 0;
        const classified = classifyDayMinutes(
          totalMinutes,
          workedIntervalsByDay.get(date) ?? [],
          schedule,
          settings.standardDailyMinutes,
        );
        const dayWalk = walkClosedSessions(dayEntries);
        const live = liveOpenSession(dayWalk, totalMinutes, workedIntervalsByDay.get(date) ?? [], schedule, settings.standardDailyMinutes, classified.overtimeMinutes);
        return {
          date,
          totalMinutes,
          normalMinutes: classified.normalMinutes,
          overtimeMinutes: classified.overtimeMinutes,
          lunchMinutes: dayWalk.lunchMinutes,
          hasOpenEntry: dayWalk.openEntradaAt !== null,
          liveMinutes: live.minutes,
          liveOvertimeMinutes: live.overtimeMinutes,
          entries: dayEntries,
        };
      });
    bucket.normalMinutes = normalMinutes;
    bucket.overtimeMinutes = overtimeMinutes;

    bucket.hasOpenEntry = openEntradaAt !== null;
    bucket.hasOpenLunch = openLunchAt !== null;
  }

  for (const log of proximityLogs) {
    const bucket = ensureBucket(log.userId, log.user);
    if (!isNearAnyEntry(log.detectedAt, bucket.entries)) {
      bucket.unmatchedProximityLogs.push({
        id: log.id,
        detectedAt: log.detectedAt,
        distanceMeters: log.distanceMeters,
      });
    }
  }

  return Array.from(byUser.values());
}

/**
 * Marcacion cargada por Administrador/Gerente a nombre de un trabajador (la
 * que falto). Debe encajar en la secuencia ENTRADA/ALMUERZO/SALIDA de ese dia
 * -- mismas reglas que el marcado normal, aplicadas sobre el dia completo
 * (la hora puede ser anterior a otras marcaciones ya cargadas). Queda
 * identificable: editedBy + motivo, sin originalTimestamp (no hubo una hora
 * "real" previa que corregir).
 */
/** Una marcacion cargada o corregida a mano no puede tener una hora que
 * todavia no llego: el estado de "hoy" y la validacion de la proxima marcacion
 * solo miran lo que ya paso, y una marcacion futura deja al trabajador
 * trabado (ej. "Ya estas en tu almuerzo" al tocar Iniciar descanso). */
function ensureNotInFuture(timestamp: Date) {
  if (timestamp.getTime() > Date.now() + CLOCK_SKEW_TOLERANCE_MS) {
    throw ApiError.badRequest(
      ErrorCode.MANUAL_PUNCH_IN_FUTURE,
      "No se puede cargar una marcación con una hora que todavía no llega",
    );
  }
}

export async function createManualTimeEntry(editor: AuthUser, input: CreateManualTimeEntryInput) {
  ensureNotInFuture(input.timestamp);
  const target = await prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, role: true } });
  if (!target) {
    throw ApiError.notFound(ErrorCode.USER_NOT_FOUND, "Usuario no encontrado");
  }
  if (!PUNCHING_ROLES.includes(target.role)) {
    throw ApiError.badRequest(ErrorCode.USER_CANNOT_PUNCH_TIME, "Este usuario no marca horario");
  }

  const { start, end } = arubaDayRangeUtc(arubaDateKey(input.timestamp));
  const [dayEntries, previous] = await Promise.all([
    prisma.timeEntry.findMany({
      where: { userId: input.userId, timestamp: { gte: start, lt: end } },
      select: { type: true, timestamp: true },
    }),
    prisma.timeEntry.findFirst({
      where: { userId: input.userId, timestamp: { lt: start } },
      orderBy: { timestamp: "desc" },
      select: { type: true },
    }),
  ]);

  // Una sesion abierta desde el dia anterior (ENTRADA nocturna) sigue vigente
  // al empezar este dia.
  let last: LastEntry = previous && previous.type !== PunchType.SALIDA ? { type: previous.type } : null;
  const replay = [...dayEntries, { type: input.type, timestamp: input.timestamp }].sort(
    (a, b) => a.timestamp.getTime() - b.timestamp.getTime(),
  );
  // Si ese dia empieza con una ENTRADA, la jornada abierta de antes era una
  // salida olvidada (no una sesion nocturna): se ignora, igual que al marcar
  // en vivo (getLastEntry solo mira el dia actual). Sin esto, una sola salida
  // olvidada dias atras impedia completar cualquier dia posterior.
  if (last && replay[0]?.type === PunchType.ENTRADA) {
    last = null;
  }
  for (const entry of replay) {
    if (!isValidPunchSequence(last, entry.type)) {
      throw ApiError.conflict(
        ErrorCode.MANUAL_PUNCH_INVALID_SEQUENCE,
        "Esta marcación no encaja en la secuencia de ese día (entrada, almuerzo, salida)",
      );
    }
    last = { type: entry.type };
  }

  return prisma.timeEntry.create({
    data: {
      userId: input.userId,
      type: input.type,
      timestamp: input.timestamp,
      source: TimeEntrySource.MANUAL,
      editedById: editor.id,
      editedAt: new Date(),
      editReason: input.reason,
    },
    include: timeEntryInclude,
  });
}

export async function updateTimeEntry(editor: AuthUser, timeEntryId: string, input: UpdateTimeEntryInput) {
  ensureNotInFuture(input.timestamp);
  const existing = await prisma.timeEntry.findUnique({ where: { id: timeEntryId } });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.TIME_ENTRY_NOT_FOUND, "Marcación no encontrada");
  }

  return prisma.timeEntry.update({
    where: { id: timeEntryId },
    data: {
      timestamp: input.timestamp,
      // Solo se guarda la primera vez que se edita — asi originalTimestamp
      // siempre refleja lo que el trabajador marco de verdad, no la ultima edicion.
      originalTimestamp: existing.originalTimestamp ?? existing.timestamp,
      editedById: editor.id,
      editedAt: new Date(),
      editReason: input.editReason,
    },
    include: timeEntryInclude,
  });
}

/** Borra una marcacion cargada por error (ej. dos "Inicio de almuerzo"
 * seguidos al completar la hoja de horas). Solo Administrador/Gerente (ver
 * la ruta). La foto de entrada, si tenia, se borra de Cloudinary a mejor
 * esfuerzo: si falla, la marcacion igual queda borrada. */
export async function deleteTimeEntry(timeEntryId: string) {
  const existing = await prisma.timeEntry.findUnique({ where: { id: timeEntryId } });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.TIME_ENTRY_NOT_FOUND, "Marcación no encontrada");
  }
  await prisma.timeEntry.delete({ where: { id: timeEntryId } });
  if (existing.photoPublicId) {
    await deleteImage(existing.photoPublicId).catch(() => undefined);
  }
}

export interface TodayTimeStatus {
  lastPunchType: PunchType | null;
  // Que botones deberia mostrar el cliente ahora mismo — unica fuente de
  // verdad (isValidPunchSequence), el cliente no reimplementa la secuencia.
  validNextTypes: PunchType[];
  workedMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  lunchMinutes: number;
  // null si el usuario no tiene hourlyRate configurado (ej. no todos los
  // roles lo tienen) — no hay estimado sensato sin una tarifa base.
  earningsEstimate: number | null;
  // Hora de la ENTRADA de la sesion abierta (ISO), null si no hay ninguna
  // abierta -- el cliente arma un cronometro en vivo a partir de esto (le
  // resta a "ahora" del lado del navegador) en vez de pedirle al servidor
  // cada segundo el tiempo transcurrido.
  openEntradaAt: string | null;
  // Descanso en curso (ISO del ALMUERZO_INICIO), null si no esta en descanso.
  openLunchAt: string | null;
  // Minutos de descanso ya cerrados hoy (sin contar el que esta en curso).
  closedBreakMinutes: number;
  // Descanso ya cerrado dentro de la jornada abierta: el cronometro de
  // "tiempo trabajado" del cliente lo descuenta.
  openSessionBreakMinutes: number;
  // Minutos de descanso permitidos por dia y hora de salida a almorzar
  // (CompanySettings) -- para el cronometro y el "proximo movimiento".
  breakMinutesAllowed: number;
  lunchStartTime: string;
  // Ventanas de la empresa, para el "proximo movimiento" de quien no tiene
  // horario propio cargado.
  morningWindowStart: string;
  morningWindowEnd: string;
  afternoonWindowStart: string;
  afternoonWindowEnd: string;
  // Horario configurado del trabajador (HH:mm), null si no tiene uno cargado
  // -- el cliente lo usa solo para mostrar un indicador informativo ("dentro/
  // fuera de tu horario ahora"), la clasificacion real ya viene aplicada en
  // normalMinutes/overtimeMinutes de mas arriba.
  scheduledStartTime: string | null;
  scheduledEndTime: string | null;
}

/**
 * Estado de hoy para el trabajador autenticado, en vivo: si tiene una sesion
 * o un almuerzo abiertos, usa la hora actual como si fuera el "corte" (sin
 * escribir nada) para que el contador de horas/ganancia estimada avance
 * mientras la pantalla esta abierta, en vez de quedar congelado desde la
 * ultima marcacion. Mismo pairing ENTRADA/ALMUERZO_INICIO/ALMUERZO_FIN/
 * SALIDA que getSummary (ver walkClosedSessions), mas la sesion abierta.
 */
export async function getTodayStatus(user: AuthUser): Promise<TodayTimeStatus> {
  const start = arubaStartOfTodayUtc();
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  const [entries, settings, fullUser] = await Promise.all([
    // Solo lo que ya paso (mismo criterio que getLastEntry, que valida la
    // proxima marcacion): una marcacion cargada a mano con hora futura no
    // debe cambiar los botones, o la pantalla y el servidor no coinciden.
    prisma.timeEntry.findMany({
      where: { userId: user.id, timestamp: { gte: start, lt: end, lte: new Date(Date.now() + CLOCK_SKEW_TOLERANCE_MS) } },
      orderBy: { timestamp: "asc" },
      select: { type: true, timestamp: true },
    }),
    settingsService.getSettings(),
    prisma.user.findUnique({
      where: { id: user.id },
      select: { hourlyRate: true, overtimeHourlyRate: true, scheduledStartTime: true, scheduledEndTime: true },
    }),
  ]);

  const now = new Date();
  const {
    netMinutes,
    lunchMinutes,
    openEntradaAt,
    openLunchAt,
    sessionLunchMinutesSoFar,
    liveIntervalStart,
    workedIntervalsByDay,
  } = walkClosedSessions(entries);

  let liveNetMinutes = netMinutes;
  let liveLunchMinutes = lunchMinutes;

  if (openEntradaAt) {
    if (openLunchAt) {
      // En almuerzo ahora mismo: las horas trabajadas se congelan en el
      // momento en que empezo el almuerzo, no siguen sumando.
      const sessionWorkedSoFar = (openLunchAt.getTime() - openEntradaAt.getTime()) / 60000 - sessionLunchMinutesSoFar;
      liveNetMinutes += Math.max(0, sessionWorkedSoFar);
      liveLunchMinutes += (now.getTime() - openLunchAt.getTime()) / 60000;
    } else {
      const sessionWorkedSoFar = (now.getTime() - openEntradaAt.getTime()) / 60000 - sessionLunchMinutesSoFar;
      liveNetMinutes += Math.max(0, sessionWorkedSoFar);
    }
  }

  // Mismos tramos ya cerrados de hoy (workedIntervalsByDay) mas, si hay una
  // sesion abierta y no esta en almuerzo, el tramo que sigue acumulandose
  // ahora mismo (liveIntervalStart -> now) -- classifyDayMinutes es la misma
  // funcion que usa getSummary, una sola fuente de verdad para la regla de
  // clasificacion en los dos casos (historico y en vivo).
  const todayKey = arubaDateKey(start);
  const todayIntervals = [...(workedIntervalsByDay.get(todayKey) ?? [])];
  if (openEntradaAt && !openLunchAt && liveIntervalStart) {
    todayIntervals.push({ start: liveIntervalStart, end: now });
  }
  const schedule =
    fullUser?.scheduledStartTime && fullUser?.scheduledEndTime
      ? {
          start: parseMinutesSinceMidnight(fullUser.scheduledStartTime),
          end: parseMinutesSinceMidnight(fullUser.scheduledEndTime),
        }
      : null;
  const { normalMinutes, overtimeMinutes } = classifyDayMinutes(
    liveNetMinutes,
    todayIntervals,
    schedule,
    settings.standardDailyMinutes,
  );

  const lastPunchType = entries.length > 0 ? entries[entries.length - 1].type : null;
  const lastEntry: LastEntry = lastPunchType ? { type: lastPunchType } : null;
  const validNextTypes = ALL_PUNCH_TYPES.filter((type) => isValidPunchSequence(lastEntry, type));

  let earningsEstimate: number | null = null;
  if (fullUser?.hourlyRate) {
    const normalRate = fullUser.hourlyRate.toNumber();
    const overtimeRate = fullUser.overtimeHourlyRate ? fullUser.overtimeHourlyRate.toNumber() : normalRate;
    earningsEstimate =
      Math.round(((normalMinutes / 60) * normalRate + (overtimeMinutes / 60) * overtimeRate) * 100) / 100;
  }

  return {
    lastPunchType,
    validNextTypes,
    workedMinutes: Math.round(liveNetMinutes),
    normalMinutes: Math.round(normalMinutes),
    overtimeMinutes: Math.round(overtimeMinutes),
    lunchMinutes: Math.round(liveLunchMinutes),
    earningsEstimate,
    openEntradaAt: openEntradaAt ? openEntradaAt.toISOString() : null,
    openLunchAt: openEntradaAt && openLunchAt ? openLunchAt.toISOString() : null,
    closedBreakMinutes: Math.round(lunchMinutes),
    openSessionBreakMinutes: openEntradaAt ? sessionLunchMinutesSoFar : 0,
    breakMinutesAllowed: settings.breakMinutes,
    lunchStartTime: settings.lunchStartTime,
    morningWindowStart: settings.morningWindowStart,
    morningWindowEnd: settings.morningWindowEnd,
    afternoonWindowStart: settings.afternoonWindowStart,
    afternoonWindowEnd: settings.afternoonWindowEnd,
    scheduledStartTime: fullUser?.scheduledStartTime ?? null,
    scheduledEndTime: fullUser?.scheduledEndTime ?? null,
  };
}
