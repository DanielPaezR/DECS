import { ActivityPauseReason, ActivityStatus, Prisma } from "@prisma/client";
import { pausedMinutes, unionMinutes, workIntervals, workedMinutes } from "../activities/activityTimer";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { arubaDateKey } from "../../utils/geo";
import { formatHoursLabel } from "../../utils/formatHours";
import { renderReportPdf, renderReportXlsx, type ReportDocument } from "../reports/reportDocument";
import type { WorkLogFilters } from "./work-log.validators";

/**
 * Registro de trabajos: la tabla que antes se llenaba a mano (colaborador,
 * fecha, proyecto, cliente, hora inicio/fin, zona, actividad). Sale de las
 * actividades que se iniciaron o terminaron: el boton Iniciar marca
 * startedAt y Terminar marca completedAt.
 */
const WORK_LOG_STATUSES: ActivityStatus[] = [
  ActivityStatus.EN_PROGRESO,
  ActivityStatus.PAUSADA,
  ActivityStatus.COMPLETADA,
  ActivityStatus.EN_REVISION,
  ActivityStatus.RECHAZADA,
];
// Terminadas por el tecnico (con hora de fin), revisadas o no.
const FINISHED: ActivityStatus[] = [ActivityStatus.COMPLETADA, ActivityStatus.EN_REVISION, ActivityStatus.RECHAZADA];

const workLogSelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  category: true,
  scheduledDate: true,
  startedAt: true,
  completedAt: true,
  project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
  assignments: {
    select: { startedAt: true, endedAt: true, user: { select: { id: true, name: true } } },
    orderBy: { assignedAt: "asc" },
  },
  pauses: {
    select: { userId: true, pausedAt: true, resumedAt: true, reason: true, automatic: true },
    orderBy: { pausedAt: "asc" },
  },
} satisfies Prisma.ActivitySelect;

type WorkLogActivity = Prisma.ActivityGetPayload<{ select: typeof workLogSelect }>;

/**
 * Una fila por tecnico y actividad: cada uno inicia, pausa y reanuda su
 * propio tiempo, asi que sus horas son independientes.
 */
export interface WorkLogRow {
  /** activityId:userId */
  id: string;
  activityId: string;
  /** Dia (Aruba) en que se hizo: el de inicio, o el de cierre si no hay inicio. */
  day: string;
  title: string;
  description: string | null;
  status: ActivityStatus;
  category: string | null;
  /** Hora en que este tecnico inicio / termino. */
  startedAt: string | null;
  completedAt: string | null;
  /** Minutos trabajados por este tecnico (menos sus pausas); null si falta inicio o fin. */
  minutes: number | null;
  /** Minutos en pausa de este tecnico (hasta el fin, o hasta ahora si sigue abierta). */
  pausedMinutes: number;
  pauses: { pausedAt: string; resumedAt: string | null; reason: ActivityPauseReason; automatic: boolean }[];
  /** Duracion de la actividad: tiempo en que al menos un tecnico estaba trabajando (igual en todas sus filas). */
  activityMinutes: number | null;
  project: { id: string; name: string };
  client: { id: string; name: string } | null;
  /** El tecnico de esta fila (lista de uno; vacia si la actividad no tiene asignados). */
  workers: { id: string; name: string }[];
}

type PauseRow = WorkLogActivity["pauses"][number];

function toRows(activity: WorkLogActivity): WorkLogRow[] {
  const timers =
    activity.assignments.length > 0
      ? activity.assignments
          .filter((assignment) => assignment.startedAt || activity.completedAt)
          .map((assignment) => ({
            worker: assignment.user,
            startedAt: assignment.startedAt,
            endedAt: assignment.endedAt,
            pauses: activity.pauses.filter((pause) => pause.userId === assignment.user.id),
          }))
      : [{ worker: null, startedAt: activity.startedAt, endedAt: activity.completedAt, pauses: activity.pauses }];

  const intervals = timers.flatMap((timer) =>
    timer.startedAt && timer.endedAt ? workIntervals(timer.startedAt, timer.endedAt, timer.pauses) : [],
  );
  const activityMinutes = activity.completedAt && intervals.length > 0 ? unionMinutes(intervals) : activity.completedAt ? 0 : null;

  return timers.map((timer) => {
    const reference = timer.startedAt ?? activity.completedAt ?? activity.scheduledDate;
    const end = timer.endedAt ?? new Date();
    return {
      id: `${activity.id}:${timer.worker?.id ?? "-"}`,
      activityId: activity.id,
      day: reference ? arubaDateKey(reference) : "",
      title: activity.title,
      description: activity.description,
      status: activity.status,
      category: activity.category,
      startedAt: timer.startedAt?.toISOString() ?? null,
      completedAt: timer.endedAt?.toISOString() ?? null,
      minutes: workedMinutes(timer.startedAt, timer.endedAt, timer.pauses),
      pausedMinutes: pausedMinutes(timer.pauses, end),
      pauses: timer.pauses.map((pause: PauseRow) => ({
        pausedAt: pause.pausedAt.toISOString(),
        resumedAt: pause.resumedAt?.toISOString() ?? null,
        reason: pause.reason,
        automatic: pause.automatic,
      })),
      activityMinutes,
      project: { id: activity.project.id, name: activity.project.name },
      client: activity.project.client,
      workers: timer.worker ? [timer.worker] : [],
    };
  });
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export async function listWorkLog(filters: WorkLogFilters = {}): Promise<WorkLogRow[]> {
  const activities = await prisma.activity.findMany({
    where: {
      status: { in: WORK_LOG_STATUSES },
      OR: [{ startedAt: { not: null } }, { completedAt: { not: null } }],
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(filters.clientId ? { project: { clientId: filters.clientId } } : {}),
      ...(filters.workerId ? { assignments: { some: { userId: filters.workerId } } } : {}),
    },
    select: workLogSelect,
    orderBy: [{ startedAt: "desc" }, { completedAt: "desc" }],
  });

  const query = filters.q ? normalize(filters.q.trim()) : "";
  return activities
    .flatMap(toRows)
    .filter((row) => !filters.workerId || row.workers.some((worker) => worker.id === filters.workerId))
    .filter((row) => (!filters.from || row.day >= filters.from) && (!filters.to || row.day <= filters.to))
    .filter((row) => {
      if (!query) {
        return true;
      }
      const haystack = [row.title, row.description ?? "", row.project.name, row.client?.name ?? "", ...row.workers.map((w) => w.name)]
        .map(normalize)
        .join(" ");
      return haystack.includes(query);
    })
    .sort((a, b) => (a.day === b.day ? (b.startedAt ?? "").localeCompare(a.startedAt ?? "") : b.day.localeCompare(a.day)));
}

/**
 * Correccion manual de las horas de un tecnico (ej. olvido tocar Iniciar).
 * Devuelve todas las filas de la actividad (la duracion de la actividad
 * cambia para todas).
 */
export async function updateWorkLogTimes(
  activityId: string,
  userId: string | null,
  startedAt: Date | null,
  completedAt: Date | null,
): Promise<WorkLogRow[]> {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true, status: true, assignments: { select: { userId: true } } },
  });
  if (!activity) {
    throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Actividad no encontrada");
  }
  if (startedAt && completedAt && startedAt.getTime() > completedAt.getTime()) {
    throw ApiError.badRequest(ErrorCode.WORK_LOG_INVALID_TIMES, "La hora de inicio debe ser antes de la hora de fin");
  }
  if (FINISHED.includes(activity.status) && !completedAt) {
    throw ApiError.badRequest(ErrorCode.WORK_LOG_INVALID_TIMES, "Una actividad completada necesita hora de fin");
  }
  if (!FINISHED.includes(activity.status) && completedAt) {
    throw ApiError.badRequest(ErrorCode.WORK_LOG_INVALID_TIMES, "La actividad todavia no esta completada");
  }

  if (userId) {
    if (!activity.assignments.some((assignment) => assignment.userId === userId)) {
      throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Ese tecnico no esta en la actividad");
    }
    await prisma.$transaction(async (tx) => {
      await tx.activityAssignment.update({
        where: { activityId_userId: { activityId, userId } },
        data: { startedAt, endedAt: startedAt ? completedAt : null },
      });
      // La actividad empieza con el primer tecnico que inicio.
      const first = await tx.activityAssignment.findFirst({
        where: { activityId, startedAt: { not: null } },
        orderBy: { startedAt: "asc" },
        select: { startedAt: true },
      });
      await tx.activity.update({ where: { id: activityId }, data: { startedAt: first?.startedAt ?? null } });
    });
  } else {
    await prisma.activity.update({ where: { id: activityId }, data: { startedAt, completedAt } });
  }

  const updated = await prisma.activity.findUniqueOrThrow({ where: { id: activityId }, select: workLogSelect });
  return toRows(updated);
}

const TIME_FORMATTER = new Intl.DateTimeFormat("es", {
  timeZone: "America/Aruba",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function formatTime(iso: string | null): string {
  return iso ? TIME_FORMATTER.format(new Date(iso)) : "—";
}

function formatDay(day: string): string {
  if (!day) {
    return "—";
  }
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

const CATEGORY_LABELS: Record<string, string> = {
  COCINA: "Cocina",
  SALA: "Sala",
  CUARTO_PRINCIPAL: "Cuarto principal",
  CUARTO_SECUNDARIO: "Cuarto secundario",
  BANIO: "Baño",
  EXTERIOR: "Exterior",
  GARAJE: "Garaje",
  OTRO: "Otro",
};

const PAUSE_REASON_LABELS: Record<ActivityPauseReason, string> = {
  EMERGENCIA: "Emergencia",
  OTRA_ACTIVIDAD: "Otra actividad",
  OTRO: "Otro",
};

/** "45m (Emergencia, Otra actividad)" o "" si no hubo pausas. */
function pauseSummary(row: WorkLogRow): string {
  if (row.pauses.length === 0) {
    return "";
  }
  const reasons = [...new Set(row.pauses.map((pause) => PAUSE_REASON_LABELS[pause.reason]))].join(", ");
  return `${formatHoursLabel(row.pausedMinutes / 60)} (${reasons})`;
}

export async function exportWorkLog(filters: WorkLogFilters, format: "pdf" | "xlsx") {
  const rows = await listWorkLog(filters);
  // Duracion de cada actividad una sola vez; horas-hombre = suma de cada tecnico.
  const activityMinutes = new Map(rows.map((row) => [row.activityId, row.activityMinutes ?? 0]));
  const totalMinutes = [...activityMinutes.values()].reduce((sum, minutes) => sum + minutes, 0);
  const manMinutes = rows.reduce((sum, row) => sum + (row.minutes ?? 0), 0);

  const byProject = new Map<string, { name: string; client: string; count: number; minutes: number; manMinutes: number }>();
  const counted = new Set<string>();
  for (const row of rows) {
    const entry = byProject.get(row.project.id) ?? {
      name: row.project.name,
      client: row.client?.name ?? "—",
      count: 0,
      minutes: 0,
      manMinutes: 0,
    };
    if (!counted.has(row.activityId)) {
      counted.add(row.activityId);
      entry.count += 1;
      entry.minutes += row.activityMinutes ?? 0;
    }
    entry.manMinutes += row.minutes ?? 0;
    byProject.set(row.project.id, entry);
  }

  const rangeLabel =
    filters.from && filters.to
      ? filters.from === filters.to
        ? formatDay(filters.from)
        : `${formatDay(filters.from)} al ${formatDay(filters.to)}`
      : "Todo el historial";

  const doc: ReportDocument = {
    title: "Registro de trabajos",
    subtitle: rangeLabel,
    generatedAt: new Date(),
    summary: [
      { label: "Actividades", value: String(activityMinutes.size) },
      { label: "Horas trabajadas", value: formatHoursLabel(totalMinutes / 60) },
      { label: "Horas-hombre", value: formatHoursLabel(manMinutes / 60) },
    ],
    sections: [
      {
        title: "Trabajos",
        columns: ["Colaborador", "Fecha", "Proyecto", "Cliente", "Hora inicio", "Hora fin", "Pausas", "Total", "Zona", "Actividad"],
        rows: rows.map((row) => [
          row.workers.map((w) => w.name).join(" - ") || "—",
          formatDay(row.day),
          row.project.name,
          row.client?.name ?? "—",
          formatTime(row.startedAt),
          formatTime(row.completedAt),
          pauseSummary(row),
          row.minutes === null ? "—" : formatHoursLabel(row.minutes / 60),
          row.category ? (CATEGORY_LABELS[row.category] ?? row.category) : "—",
          row.description ? `${row.title}: ${row.description}` : row.title,
        ]),
      },
      {
        title: "Total por proyecto",
        columns: ["Proyecto", "Cliente", "Actividades", "Horas", "Horas-hombre"],
        rows: [...byProject.values()]
          .sort((a, b) => b.minutes - a.minutes)
          .map((entry) => [
            entry.name,
            entry.client,
            String(entry.count),
            formatHoursLabel(entry.minutes / 60),
            formatHoursLabel(entry.manMinutes / 60),
          ]),
      },
    ],
  };

  const suffix = filters.from && filters.to ? `-${filters.from}-al-${filters.to}` : "";
  if (format === "pdf") {
    return {
      buffer: await renderReportPdf(doc),
      contentType: "application/pdf",
      filename: `registro-de-trabajos${suffix}.pdf`,
    };
  }
  return {
    buffer: await renderReportXlsx(doc),
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    filename: `registro-de-trabajos${suffix}.xlsx`,
  };
}
