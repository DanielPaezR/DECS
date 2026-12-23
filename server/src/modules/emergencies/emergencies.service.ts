import { ActivityStatus, EmergencyStatus, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { sendPushToUser } from "../../utils/push";
import { myActivityInclude } from "../activities/activities.service";
import {
  backfillEmergencyActivities,
  ensureEmergencyActivity,
  syncActivityFromEmergency,
} from "./emergency-activity-sync";
import type {
  AssignEmergencyInput,
  CreateEmergencyInput,
  ListEmergenciesQuery,
  ResolveEmergencyInput,
  UpdateEmergencyInput,
} from "./emergencies.validators";

const emergencyInclude = {
  reportedBy: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
  assignments: { include: { user: { select: { id: true, name: true } } } },
  activity: { select: { id: true, status: true } },
} as const;

async function ensureProjectExists(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) {
    throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
  }
}

async function getEmergencyOrThrow(emergencyId: string) {
  const emergency = await prisma.emergency.findUnique({ where: { id: emergencyId } });
  if (!emergency) {
    throw ApiError.notFound(ErrorCode.EMERGENCY_NOT_FOUND, "Emergencia no encontrada");
  }
  return emergency;
}

/**
 * Flujo esperado: ADMINISTRADOR/GERENTE/SUPERVISOR crea la emergencia y la
 * asigna directo (REPORTADA -> ASIGNADA es automatico en assignWorker, no
 * hace falta un paso previo de "reportar sin asignar"), la marca
 * EN_PROGRESO cuando corresponde, y la resuelve al final. RESUELTA es
 * terminal a proposito: antes no habia ninguna validacion aca, lo que
 * permitia resolver sin haber asignado a nadie, "resolver" dos veces, y
 * reabrir (PATCH status=EN_PROGRESO) una ya resuelta dejando
 * resolvedAt/resolutionNote de la resolucion anterior — un registro
 * inconsistente.
 *
 * ASIGNADA no aparece como target de ninguna transicion manual: solo se
 * fija automaticamente al asignar (ver assignWorker), nunca a mano via PATCH.
 */
const MANUAL_STATUS_TRANSITIONS: Partial<Record<EmergencyStatus, EmergencyStatus[]>> = {
  [EmergencyStatus.ASIGNADA]: [EmergencyStatus.EN_PROGRESO],
};

// Resolver exige que la emergencia ya tenga "datos de asignacion" (paso por
// ASIGNADA en algun momento) — no se puede resolver algo recien reportado
// que todavia no se le encargo a nadie.
const RESOLVABLE_STATUSES: EmergencyStatus[] = [EmergencyStatus.ASIGNADA, EmergencyStatus.EN_PROGRESO];

export async function createEmergency(reporterId: string, input: CreateEmergencyInput) {
  if (input.projectId) {
    await ensureProjectExists(input.projectId);
  }

  return prisma.emergency.create({
    data: {
      projectId: input.projectId,
      title: input.title,
      description: input.description,
      locationMapsUrl: input.locationMapsUrl,
      priority: input.priority,
      scheduledAt: input.scheduledAt,
      reportedById: reporterId,
    },
    include: emergencyInclude,
  });
}

export async function listEmergencies(filters: ListEmergenciesQuery) {
  await backfillEmergencyActivities({});
  return prisma.emergency.findMany({
    where: { ...(filters.status ? { status: filters.status } : {}) },
    include: emergencyInclude,
    orderBy: { createdAt: "desc" },
  });
}

/** Emergencias asignadas al trabajador autenticado — mismo criterio que
 * activities.service.ts listMyActivities. */
export async function listMyEmergencies(userId: string) {
  await backfillEmergencyActivities({ assignments: { some: { userId } } });
  // La actividad completa: la pantalla del tecnico muestra la misma tarjeta
  // que en Hoy (Iniciar, evidencias, terminar).
  return prisma.emergency.findMany({
    where: { assignments: { some: { userId } } },
    include: { ...emergencyInclude, activity: { include: myActivityInclude } },
    orderBy: { createdAt: "desc" },
  });
}

export async function updateEmergency(emergencyId: string, input: UpdateEmergencyInput) {
  const existing = await getEmergencyOrThrow(emergencyId);

  if (input.status !== undefined && input.status !== existing.status) {
    const allowedTargets = MANUAL_STATUS_TRANSITIONS[existing.status] ?? [];
    if (!allowedTargets.includes(input.status)) {
      throw ApiError.forbidden(
        ErrorCode.INVALID_EMERGENCY_TRANSITION,
        `No se puede pasar de ${existing.status} a ${input.status}`,
      );
    }
  }

  if (input.projectId) {
    await ensureProjectExists(input.projectId);
  }

  const updated = await prisma.emergency.update({
    where: { id: emergencyId },
    data: {
      ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.locationMapsUrl !== undefined ? { locationMapsUrl: input.locationMapsUrl } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.scheduledAt !== undefined ? { scheduledAt: input.scheduledAt } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
    include: emergencyInclude,
  });
  await syncActivityFromEmergency(emergencyId);
  return updated;
}

/**
 * Asigna un trabajador a la emergencia: si todavia estaba en REPORTADA, pasa
 * a ASIGNADA en el mismo paso (no hace falta un segundo llamado manual para
 * algo que la propia asignacion ya implica). Manda push inmediato con
 * urgency "high" — a diferencia del recordatorio de marcado (cron), esto es
 * un aviso puntual apenas se decide quien va, y el navegador/push service
 * del trabajador debe priorizarlo frente a notificaciones normales.
 */
const EMERGENCY_ASSIGNABLE_ROLES: Role[] = [Role.TRABAJADOR_CAMPO, Role.SUPERVISOR, Role.ADMINISTRADOR, Role.GERENTE];

export async function assignWorker(emergencyId: string, input: AssignEmergencyInput) {
  const emergency = await getEmergencyOrThrow(emergencyId);

  if (emergency.status === EmergencyStatus.RESUELTA) {
    throw ApiError.forbidden(
      ErrorCode.INVALID_EMERGENCY_TRANSITION,
      "No se puede asignar a una emergencia ya resuelta",
    );
  }

  const worker = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!worker) {
    throw ApiError.notFound(ErrorCode.USER_NOT_FOUND, "Usuario no encontrado");
  }
  // Ademas de los tecnicos, el jefe (Supervisor/Administrador/Gerente) tambien
  // puede ir a atender una emergencia. Mercaderista no.
  if (!EMERGENCY_ASSIGNABLE_ROLES.includes(worker.role) || !worker.isActive) {
    throw ApiError.badRequest(
      ErrorCode.USER_NOT_FIELD_WORKER,
      `El usuario ${worker.name} no puede atender emergencias`,
    );
  }

  const existing = await prisma.emergencyAssignment.findUnique({
    where: { emergencyId_userId: { emergencyId, userId: input.userId } },
  });
  if (existing) {
    throw ApiError.conflict(ErrorCode.ALREADY_ASSIGNED, "El trabajador ya está asignado a esta emergencia");
  }

  const assignment = await prisma.$transaction(async (tx) => {
    const created = await tx.emergencyAssignment.create({
      data: { emergencyId, userId: input.userId },
      include: { user: { select: { id: true, name: true } } },
    });

    if (emergency.status === EmergencyStatus.REPORTADA || input.scheduledAt) {
      await tx.emergency.update({
        where: { id: emergencyId },
        data: {
          ...(emergency.status === EmergencyStatus.REPORTADA ? { status: EmergencyStatus.ASIGNADA } : {}),
          ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}),
        },
      });
    }

    // La emergencia le llega al tecnico como una actividad.
    await ensureEmergencyActivity(tx, emergencyId);

    return created;
  });

  const locationSuffix = emergency.locationMapsUrl ? ` — ${emergency.locationMapsUrl}` : "";
  const scheduledAt = input.scheduledAt ?? emergency.scheduledAt;
  const whenPrefix = scheduledAt
    ? `${scheduledAt.toLocaleString("es", { timeZone: "America/Aruba", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} — `
    : "";
  sendPushToUser(
    input.userId,
    {
      title: "Emergencia asignada",
      body: `${whenPrefix}${emergency.title}: ${emergency.description}${locationSuffix}`,
      // Ruta real del cliente es "/my-emergencies" (ver App.tsx) -- "/emergencies/mine"
      // no existe como ruta, el service worker terminaba abriendo el home.
      url: "/my-emergencies",
    },
    { urgency: "high" },
  ).catch((error) => {
    console.error(`No se pudo notificar al trabajador ${input.userId} de la emergencia ${emergencyId}:`, error);
  });

  return assignment;
}

/** Resuelve la emergencia: resolvedAt siempre se fija en este mismo paso,
 * junto con el status — nunca se setea uno sin el otro (ver comentario en
 * el schema). resolutionNote es opcional: puede resolverse sin explicar nada.
 * Exige ASIGNADA o EN_PROGRESO (ver RESOLVABLE_STATUSES): ni una recien
 * reportada sin asignar, ni una ya resuelta (terminal), pueden resolverse. */
export async function resolveEmergency(emergencyId: string, input: ResolveEmergencyInput) {
  const existing = await getEmergencyOrThrow(emergencyId);

  if (!RESOLVABLE_STATUSES.includes(existing.status)) {
    throw ApiError.forbidden(
      ErrorCode.INVALID_EMERGENCY_TRANSITION,
      existing.status === EmergencyStatus.RESUELTA
        ? "Esta emergencia ya fue resuelta"
        : "No se puede resolver una emergencia que todavía no fue asignada",
    );
  }

  // Resuelta a mano antes de que el tecnico la empezara: su actividad ya no
  // hace falta, se cancela para que no le quede pendiente.
  if (existing.activityId) {
    await prisma.activity.updateMany({
      where: { id: existing.activityId, status: ActivityStatus.PENDIENTE },
      data: { status: ActivityStatus.CANCELADA },
    });
  }

  return prisma.emergency.update({
    where: { id: emergencyId },
    data: {
      status: EmergencyStatus.RESUELTA,
      resolvedAt: new Date(),
      resolutionNote: input.resolutionNote,
    },
    include: emergencyInclude,
  });
}

/** Borra una emergencia (cancelada o cargada por error). Sus asignaciones se
 * borran en cascada. */
export async function deleteEmergency(emergencyId: string) {
  const emergency = await getEmergencyOrThrow(emergencyId);
  await prisma.emergency.delete({ where: { id: emergencyId } });
  // Su actividad se borra tambien si nadie la empezo; si ya tiene tiempo o
  // evidencias se queda, para no perder ese registro.
  if (emergency.activityId) {
    const activity = await prisma.activity.findUnique({
      where: { id: emergency.activityId },
      select: { status: true, startedAt: true, _count: { select: { evidences: true, timeEntries: true } } },
    });
    if (
      activity &&
      activity.status === ActivityStatus.PENDIENTE &&
      !activity.startedAt &&
      activity._count.evidences === 0 &&
      activity._count.timeEntries === 0
    ) {
      await prisma.activity.delete({ where: { id: emergency.activityId } });
    }
  }
}
