import { ActivityPauseReason, ActivityStatus, Prisma } from "@prisma/client";
import { pausedMinutes, workedMinutes } from "../activities/activityTimer";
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
const WORK_LOG_STATUSES: ActivityStatus[] = [ActivityStatus.EN_PROGRESO, ActivityStatus.PAUSADA, ActivityStatus.COMPLETADA];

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
  assignments: { select: { user: { select: { id: true, name: true } } }, orderBy: { assignedAt: "asc" } },
  pauses: { select: { pausedAt: true, resumedAt: true, reason: true, automatic: true }, orderBy: { pausedAt: "asc" } },
} satisfies Prisma.ActivitySelect;

type WorkLogActivity = Prisma.ActivityGetPayload<{ select: typeof workLogSelect }>;

export interface WorkLogRow {
  id: string;
  /** Dia (Aruba) en que se hizo: el de inicio, o el de cierre si no hay inicio. */
  day: string;
  title: string;
  description: string | null;
  status: ActivityStatus;
  category: string | null;
  startedAt: string | null;
  completedAt: string | null;
  /** Minutos trabajados (Iniciar a Terminar menos pausas); null si falta alguno de los dos. */
  minutes: number | null;
  /** Minutos en pausa (hasta Terminar, o hasta ahora si sigue abierta). */
  pausedMinutes: number;
  pauses: { pausedAt: string; resumedAt: string | null; reason: ActivityPauseReason; automatic: boolean }[];
  project: { id: string; name: string };
  client: { id: string; name: string } | null;
  workers: { id: string; name: string }[];
}

function toRow(activity: WorkLogActivity): WorkLogRow {
  const reference = activity.startedAt ?? activity.completedAt ?? activity.scheduledDate;
  const minutes = workedMinutes(activity.startedAt, activity.completedAt, activity.pauses);
  const paused = pausedMinutes(activity.pauses, activity.completedAt ?? new Date());
  return {
    id: activity.id,
    day: reference ? arubaDateKey(reference) : "",
    title: activity.title,
    description: activity.description,
    status: activity.status,
    category: activity.category,
    startedAt: activity.startedAt?.toISOString() ?? null,
    completedAt: activity.completedAt?.toISOString() ?? null,
    minutes,
    pausedMinutes: paused,
    pauses: activity.pauses.map((pause) => ({
      pausedAt: pause.pausedAt.toISOString(),
      resumedAt: pause.resumedAt?.toISOString() ?? null,
      reason: pause.reason,
      automatic: pause.automatic,
    })),
    project: { id: activity.project.id, name: activity.project.name },
    client: activity.project.client,
    workers: activity.assignments.map((assignment) => assignment.user),
  };
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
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
    .map(toRow)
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

/** Correccion manual de las horas (ej. el tecnico olvido tocar Terminar). */
export async function updateWorkLogTimes(activityId: string, startedAt: Date | null, completedAt: Date | null) {
  const activity = await prisma.activity.findUnique({ where: { id: activityId }, select: { id: true, status: true } });
  if (!activity) {
    throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Actividad no encontrada");
  }
  if (startedAt && completedAt && startedAt.getTime() > completedAt.getTime()) {
    throw ApiError.badRequest(ErrorCode.WORK_LOG_INVALID_TIMES, "La hora de inicio debe ser antes de la hora de fin");
  }
  if (activity.status === ActivityStatus.COMPLETADA && !completedAt) {
    throw ApiError.badRequest(ErrorCode.WORK_LOG_INVALID_TIMES, "Una actividad completada necesita hora de fin");
  }
  if (activity.status !== ActivityStatus.COMPLETADA && completedAt) {
    throw ApiError.badRequest(ErrorCode.WORK_LOG_INVALID_TIMES, "La actividad todavia no esta completada");
  }
  const updated = await prisma.activity.update({
    where: { id: activityId },
    data: { startedAt, completedAt },
    select: workLogSelect,
  });
  return toRow(updated);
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
  const totalMinutes = rows.reduce((sum, row) => sum + (row.minutes ?? 0), 0);
  const manMinutes = rows.reduce((sum, row) => sum + (row.minutes ?? 0) * Math.max(1, row.workers.length), 0);

  const byProject = new Map<string, { name: string; client: string; count: number; minutes: number; manMinutes: number }>();
  for (const row of rows) {
    const entry = byProject.get(row.project.id) ?? {
      name: row.project.name,
      client: row.client?.name ?? "—",
      count: 0,
      minutes: 0,
      manMinutes: 0,
    };
    entry.count += 1;
    entry.minutes += row.minutes ?? 0;
    entry.manMinutes += (row.minutes ?? 0) * Math.max(1, row.workers.length);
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
      { label: "Actividades", value: String(rows.length) },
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
