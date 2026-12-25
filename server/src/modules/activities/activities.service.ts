import { ActivityPauseReason, ActivityStatus, EvidenceStatus, MediaType, Prisma, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { syncEmergencyFromActivity } from "../emergencies/emergency-activity-sync";
import {
  ACTIVITY_REFERENCE_IMAGES_FOLDER,
  deleteImage,
  ensureMediaWithinSizeLimit,
  isVideoMimeType,
  uploadImage,
} from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { sendPushToUser } from "../../utils/push";
import type { CreateActivityInput, SkipActivityInput, UpdateActivityInput } from "./activities.validators";

type AuthUser = { id: string; role: Role };

// Usado para los chequeos de permiso explicitos de este archivo (ver
// updateActivityStatus/skipActivity) — no confundir con el MANAGERS de
// activities.routes.ts, que gatea rutas enteras; este es a nivel de service,
// para las dos rutas que no tienen authorize() y dependen de logica interna.
const MANAGERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];

const activityInclude = {
  assignments: { include: { user: { select: { id: true, name: true } } } },
  skippedBy: { select: { id: true, name: true } },
  pauses: {
    select: { id: true, userId: true, pausedAt: true, resumedAt: true, reason: true, automatic: true },
    orderBy: { pausedAt: "asc" },
  },
  _count: { select: { evidences: true } },
} as const;

/** Mismo shape que listMyActivities (lo que necesita MyActivityCard). */
export const myActivityInclude = {
  ...activityInclude,
  project: { select: { id: true, name: true, address: true, mapsUrl: true, workType: true } },
} as const;

/** Un Trabajador de Campo solo ve actividades donde está asignado. */
function visibilityWhere(user: AuthUser) {
  if (user.role === Role.TRABAJADOR_CAMPO) {
    return { assignments: { some: { userId: user.id } } };
  }
  return {};
}

export async function listActivitiesForProject(
  user: AuthUser,
  projectId: string,
  filters: { status?: ActivityStatus; assignedToId?: string },
) {
  await ensureProjectExists(projectId);

  return prisma.activity.findMany({
    where: {
      projectId,
      ...visibilityWhere(user),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.assignedToId ? { assignments: { some: { userId: filters.assignedToId } } } : {}),
    },
    include: activityInclude,
    // Programadas primero (mas cercana primero), sin fecha al final.
    orderBy: { scheduledDate: { sort: "asc", nulls: "last" } },
  });
}

export async function listMyActivities(userId: string, filters: { status?: ActivityStatus }) {
  return prisma.activity.findMany({
    where: {
      assignments: { some: { userId } },
      ...(filters.status ? { status: filters.status } : {}),
    },
    include: {
      ...activityInclude,
      project: { select: { id: true, name: true, address: true, mapsUrl: true, workType: true } },
    },
    orderBy: { scheduledDate: { sort: "asc", nulls: "last" } },
  });
}

/**
 * Actividades programadas en un rango de fechas — usado para combinar con
 * AgendaEvent en AgendaPage (ver agenda-events.service.ts), la pantalla
 * principal de actividades para todos los roles. Administrador/Gerente/
 * Supervisor ven todas (ya tienen visibilidad completa de proyectos);
 * Trabajador de Campo solo las suyas asignadas (mismo visibilityWhere que
 * listMyActivities/getActivity, no se duplica el criterio).
 */
export async function listScheduledActivities(user: AuthUser, from: Date, to: Date, assignedUserId?: string) {
  // El filtro por trabajador es de gestion; el Trabajador de Campo ya ve solo las suyas.
  const assignedFilter =
    assignedUserId && user.role !== Role.TRABAJADOR_CAMPO ? { assignments: { some: { userId: assignedUserId } } } : {};
  return prisma.activity.findMany({
    where: { scheduledDate: { gte: from, lte: to }, ...visibilityWhere(user), ...assignedFilter },
    include: {
      ...activityInclude,
      // Mismo shape de project que listMyActivities (no solo id/name): el
      // calendario reusa MyActivityCard para Trabajador de Campo, que
      // necesita address/mapsUrl (boton "Como llegar") y workType (icono de
      // respaldo sin imagen de referencia).
      project: { select: { id: true, name: true, address: true, mapsUrl: true, workType: true } },
    },
    orderBy: { scheduledDate: "asc" },
  });
}

export async function getActivity(user: AuthUser, activityId: string) {
  const activity = await prisma.activity.findFirst({
    where: { id: activityId, ...visibilityWhere(user) },
    include: {
      ...activityInclude,
      project: { select: { id: true, name: true, status: true } },
      evidences: { orderBy: { createdAt: "desc" } },
    },
  });

  if (!activity) {
    throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Actividad no encontrada");
  }

  return activity;
}

export async function createActivity(
  projectId: string,
  input: CreateActivityInput,
  referenceImage?: Express.Multer.File,
) {
  await ensureProjectExists(projectId);

  if (input.assignedUserIds?.length) {
    await ensureUsersAreFieldWorkers(input.assignedUserIds);
  }

  let referenceImageUrl: string | undefined;
  let referenceImagePublicId: string | undefined;
  let referenceMediaType: MediaType | undefined;
  if (referenceImage) {
    ensureMediaWithinSizeLimit(referenceImage);
    const isVideo = isVideoMimeType(referenceImage.mimetype);
    const uploaded = await uploadImage(referenceImage.buffer, {
      folder: ACTIVITY_REFERENCE_IMAGES_FOLDER,
      resourceType: isVideo ? "video" : "image",
    });
    referenceImageUrl = uploaded.url;
    referenceImagePublicId = uploaded.publicId;
    referenceMediaType = isVideo ? MediaType.VIDEO : MediaType.IMAGEN;
  }

  return prisma.activity.create({
    data: {
      projectId,
      title: input.title,
      description: input.description,
      scheduledDate: input.scheduledDate,
      category: input.category,
      referenceImageUrl,
      referenceImagePublicId,
      referenceMediaType,
      assignments: input.assignedUserIds?.length
        ? { create: input.assignedUserIds.map((userId) => ({ userId })) }
        : undefined,
    },
    include: activityInclude,
  });
}

export async function updateActivity(
  activityId: string,
  input: UpdateActivityInput,
  referenceImage?: Express.Multer.File,
) {
  const existing = await prisma.activity.findUnique({ where: { id: activityId } });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Actividad no encontrada");
  }

  let imageFields: {
    referenceImageUrl?: string;
    referenceImagePublicId?: string;
    referenceMediaType?: MediaType;
  } = {};
  if (referenceImage) {
    ensureMediaWithinSizeLimit(referenceImage);
    const isVideo = isVideoMimeType(referenceImage.mimetype);
    const uploaded = await uploadImage(referenceImage.buffer, {
      folder: ACTIVITY_REFERENCE_IMAGES_FOLDER,
      resourceType: isVideo ? "video" : "image",
    });
    imageFields = {
      referenceImageUrl: uploaded.url,
      referenceImagePublicId: uploaded.publicId,
      referenceMediaType: isVideo ? MediaType.VIDEO : MediaType.IMAGEN,
    };

    if (existing.referenceImagePublicId) {
      // Best-effort, mismo patron que evidences.service.ts: la fila ya se va
      // a actualizar igual, un fallo limpiando la imagen vieja de Cloudinary
      // no debe tumbar la respuesta.
      try {
        await deleteImage(existing.referenceImagePublicId, existing.referenceMediaType === MediaType.VIDEO ? "video" : "image");
      } catch (error) {
        console.error(
          `No se pudo borrar la imagen de referencia anterior (public_id ${existing.referenceImagePublicId}):`,
          error,
        );
      }
    }
  }

  // Reprogramar una actividad OMITIDA (darle una fecha nueva) la vuelve a
  // PENDIENTE automaticamente — es la unica forma de "reprogramar" que pide
  // el flujo, no hace falta un cambio de estado aparte.
  // Igual una RECHAZADA (evidencia rechazada) que se reubica en otro dia: queda
  // pendiente para ese dia; el tiempo ya trabajado se conserva.
  const unskipFields =
    (existing.status === ActivityStatus.OMITIDA || existing.status === ActivityStatus.RECHAZADA) && input.scheduledDate
      ? { status: ActivityStatus.PENDIENTE }
      : {};

  return prisma.activity.update({
    where: { id: activityId },
    data: { ...input, ...imageFields, ...unskipFields },
    include: activityInclude,
  });
}

export async function deleteActivity(activityId: string) {
  await ensureActivityExists(activityId);
  // La base borra en cascada las evidencias de la actividad, pero sus fotos y
  // videos (y la imagen de referencia) quedaban para siempre en Cloudinary,
  // ocupando espacio sin que nada los use. Se leen antes de borrar la fila y
  // se borran despues, best-effort: un fallo de Cloudinary no debe impedir
  // borrar la actividad.
  const files = await prisma.activity.findUnique({
    where: { id: activityId },
    select: {
      referenceImagePublicId: true,
      referenceMediaType: true,
      evidences: { select: { imagePublicId: true, mediaType: true } },
    },
  });

  await prisma.activity.delete({ where: { id: activityId } });

  const toDelete: { publicId: string; resourceType: "image" | "video" }[] = [];
  if (files?.referenceImagePublicId) {
    toDelete.push({
      publicId: files.referenceImagePublicId,
      resourceType: files.referenceMediaType === MediaType.VIDEO ? "video" : "image",
    });
  }
  for (const evidence of files?.evidences ?? []) {
    if (evidence.imagePublicId) {
      toDelete.push({
        publicId: evidence.imagePublicId,
        resourceType: evidence.mediaType === MediaType.VIDEO ? "video" : "image",
      });
    }
  }
  for (const file of toDelete) {
    try {
      await deleteImage(file.publicId, file.resourceType);
    } catch (error) {
      console.error(`No se pudo borrar de Cloudinary un archivo de la actividad ${activityId} (public_id ${file.publicId}):`, error);
    }
  }
}

const WORKER_ALLOWED_TRANSITIONS: ActivityStatus[] = [
  ActivityStatus.EN_PROGRESO,
  ActivityStatus.PAUSADA,
  ActivityStatus.COMPLETADA,
  ActivityStatus.EN_REVISION,
];

/** El tecnico ya termino: el tiempo esta cerrado (completedAt = cuando termino).
 * COMPLETADA = realizada (aprobada), EN_REVISION = falta revisar, RECHAZADA =
 * se rechazo la evidencia. */
export const FINISHED_STATUSES: ActivityStatus[] = [
  ActivityStatus.COMPLETADA,
  ActivityStatus.EN_REVISION,
  ActivityStatus.RECHAZADA,
];

/**
 * Cuando el tecnico termina (al subir su ultima evidencia o con "Terminar"),
 * la actividad queda Realizada a esa hora: no espera ninguna aprobacion. Las
 * evidencias quedan "por revisar" como novedad para la gestion; si despues
 * rechazan una, la actividad vuelve a Rechazada para que el tecnico la
 * corrija. Sin ninguna evidencia (que no este rechazada) no se puede terminar.
 */
async function statusWhenWorkerFinishes(activityId: string): Promise<ActivityStatus> {
  const [pending, approved] = await Promise.all([
    prisma.evidence.count({ where: { activityId, status: EvidenceStatus.PENDIENTE } }),
    prisma.evidence.count({ where: { activityId, status: EvidenceStatus.APROBADA } }),
  ]);
  if (pending === 0 && approved === 0) {
    throw ApiError.badRequest(
      ErrorCode.ACTIVITY_MISSING_EVIDENCE,
      "Para terminar la actividad primero sube la evidencia (foto o video)",
    );
  }
  return ActivityStatus.COMPLETADA;
}

/**
 * Despues de revisar una evidencia de una actividad "por revisar": rechazada
 * -> la actividad queda RECHAZADA (gestion la vuelve a mandar o la
 * reprograma); aprobada y sin nada mas por revisar -> COMPLETADA (realizada).
 * La hora de terminado no cambia: es la del tecnico.
 */
export async function syncActivityAfterEvidenceReview(activityId: string, evidenceStatus: EvidenceStatus) {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { status: true, title: true, assignments: { select: { userId: true } } },
  });
  // EN_REVISION ya no se usa al terminar (queda COMPLETADA de una); se
  // acepta por las que quedaron asi de antes.
  const finished = activity?.status === ActivityStatus.COMPLETADA || activity?.status === ActivityStatus.EN_REVISION;
  if (!activity || !finished) {
    return;
  }
  if (evidenceStatus === EvidenceStatus.RECHAZADA) {
    await prisma.activity.update({ where: { id: activityId }, data: { status: ActivityStatus.RECHAZADA } });
    await Promise.all(
      activity.assignments.map((assignment) =>
        sendPushToUser(assignment.userId, {
          title: "Actividad rechazada",
          body: `"${activity.title}": revisa el comentario de la evidencia`,
          url: "/agenda",
        }).catch(() => undefined),
      ),
    );
    return;
  }
  const pending = await prisma.evidence.count({ where: { activityId, status: EvidenceStatus.PENDIENTE } });
  if (pending === 0 && activity.status === ActivityStatus.EN_REVISION) {
    await prisma.activity.update({ where: { id: activityId }, data: { status: ActivityStatus.COMPLETADA } });
    await syncEmergencyFromActivity(activityId);
  }
}

const MAX_CLIENT_TIME_AGE_MS = 3 * 24 * 60 * 60 * 1000;

/** Hora del cambio de estado: la del telefono si es creible, si no la del servidor. */
function resolveStatusTime(at: Date | undefined): Date {
  const now = new Date();
  if (!at || Number.isNaN(at.getTime())) {
    return now;
  }
  if (at.getTime() > now.getTime() || now.getTime() - at.getTime() > MAX_CLIENT_TIME_AGE_MS) {
    return now;
  }
  return at;
}

export async function updateActivityStatus(
  user: AuthUser,
  activityId: string,
  status: ActivityStatus,
  at?: Date,
  pauseReason: ActivityPauseReason = ActivityPauseReason.OTRO,
) {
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
    if (!WORKER_ALLOWED_TRANSITIONS.includes(status)) {
      throw ApiError.forbidden(
        ErrorCode.INVALID_STATUS_TRANSITION,
        "Un trabajador de campo solo puede marcar En Progreso, Pausada o Completada",
      );
    }
  } else if (!MANAGERS.includes(user.role)) {
    // Permiso explicito, no "todo lo que no es trabajador esta permitido":
    // un rol nuevo sin necesidad definida aca (ej. MERCADERISTA) no debe
    // heredar acceso de gestion de actividades por descarte.
    throw ApiError.forbidden();
  }

  // El tecnico asignado que termina no espera la revision (ver
  // statusWhenWorkerFinishes): queda "por revisar" o, si ya esta todo
  // aprobado, realizada.
  const isAssignedWorker = activity.assignments.some((a) => a.userId === user.id);
  if (
    (isAssignedWorker || user.role === Role.TRABAJADOR_CAMPO) &&
    (status === ActivityStatus.COMPLETADA || status === ActivityStatus.EN_REVISION)
  ) {
    status = await statusWhenWorkerFinishes(activityId);
  } else if (status === ActivityStatus.COMPLETADA || status === ActivityStatus.EN_REVISION) {
    // Gestion tampoco da por realizada una actividad sin evidencia (aprobada
    // o por revisar) que respalde que se hizo. Ya no queda "por revisar".
    status = ActivityStatus.COMPLETADA;
    const evidenceCount = await prisma.evidence.count({
      where: { activityId, status: { in: [EvidenceStatus.APROBADA, EvidenceStatus.PENDIENTE] } },
    });
    if (evidenceCount === 0) {
      throw ApiError.badRequest(
        ErrorCode.ACTIVITY_MISSING_APPROVED_EVIDENCE,
        "No se puede marcar como completada: necesita al menos una evidencia",
      );
    }
  }

  const time = resolveStatusTime(at);
  const isAssigned = activity.assignments.some((a) => a.userId === user.id);
  // Cada tecnico lleva su propio cronometro: el asignado mueve solo el suyo.
  // Un Administrador/Gerente/Supervisor que no esta asignado actua por toda
  // la cuadrilla.
  const workerIds = isAssigned ? [user.id] : activity.assignments.map((a) => a.userId);

  if (status === ActivityStatus.PAUSADA) {
    const runningIds = await runningWorkerIds(prisma, activityId);
    const toPause = workerIds.filter((id) => runningIds.includes(id));
    if (activity.status !== ActivityStatus.EN_PROGRESO || (activity.assignments.length > 0 && toPause.length === 0)) {
      throw ApiError.badRequest(ErrorCode.INVALID_STATUS_TRANSITION, "Solo se puede pausar un tiempo en progreso");
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (status === ActivityStatus.PENDIENTE) {
      await tx.activityPause.deleteMany({ where: { activityId } });
      await tx.activityAssignment.updateMany({ where: { activityId }, data: { startedAt: null, endedAt: null } });
      await tx.activity.update({ where: { id: activityId }, data: { status, startedAt: null, completedAt: null } });
    } else if (status === ActivityStatus.EN_PROGRESO) {
      // Iniciar / Reanudar: arranca (o sigue) el tiempo de cada tecnico, y
      // si ese tecnico tenia otra actividad corriendo, esa se pausa sola.
      for (const workerId of workerIds) {
        await startWorkerTimer(tx, activityId, workerId, time);
        await autoPauseOtherActivities(tx, workerId, activityId, time);
      }
      await tx.activity.update({
        where: { id: activityId },
        data: { status, startedAt: activity.startedAt ?? time, completedAt: null },
      });
    } else if (status === ActivityStatus.PAUSADA) {
      // Pausar: solo el tiempo de quien pausa; los demas siguen.
      for (const workerId of workerIds) {
        await pauseWorkerTimer(tx, activityId, workerId, time, pauseReason, false);
      }
      if (activity.assignments.length === 0) {
        await tx.activity.update({ where: { id: activityId }, data: { status } });
      }
      await syncRunningStatus(tx, activityId);
    } else if (FINISHED_STATUSES.includes(status) && FINISHED_STATUSES.includes(activity.status) && activity.completedAt) {
      // Ya estaba terminada (ej. de "por revisar" a realizada/rechazada): el
      // tiempo ya esta cerrado, solo cambia el estado.
      await tx.activity.update({ where: { id: activityId }, data: { status } });
    } else if (FINISHED_STATUSES.includes(status)) {
      // Terminar cierra el tiempo de todos los que estaban en la actividad.
      await tx.activityPause.updateMany({ where: { activityId, resumedAt: null }, data: { resumedAt: time } });
      await tx.activityAssignment.updateMany({
        where: { activityId, startedAt: { gt: time } },
        data: { startedAt: time },
      });
      await tx.activityAssignment.updateMany({
        where: { activityId, startedAt: { not: null }, endedAt: null },
        data: { endedAt: time },
      });
      const startedAt = activity.startedAt && activity.startedAt.getTime() > time.getTime() ? time : activity.startedAt;
      await tx.activity.update({ where: { id: activityId }, data: { status, startedAt, completedAt: time } });
    } else {
      await tx.activity.update({ where: { id: activityId }, data: { status, completedAt: null } });
    }

    return tx.activity.findUniqueOrThrow({ where: { id: activityId }, include: activityInclude });
  });
  await syncEmergencyFromActivity(activityId);
  return updated;
}

type Tx = Prisma.TransactionClient;

/** Tecnicos con el tiempo corriendo (iniciado, sin terminar y sin pausa abierta). */
async function runningWorkerIds(db: Tx | typeof prisma, activityId: string): Promise<string[]> {
  const [assignments, openPauses] = await Promise.all([
    db.activityAssignment.findMany({
      where: { activityId, startedAt: { not: null }, endedAt: null },
      select: { userId: true },
    }),
    db.activityPause.findMany({ where: { activityId, resumedAt: null }, select: { userId: true } }),
  ]);
  const pausedIds = new Set(openPauses.map((pause) => pause.userId));
  return assignments.map((a) => a.userId).filter((id) => !pausedIds.has(id));
}

async function startWorkerTimer(tx: Tx, activityId: string, userId: string, time: Date) {
  // Retoma una actividad que ya habia terminado (ej. rechazada): el tiempo
  // entre que termino y que la retoma no se cuenta como trabajado.
  const finished = await tx.activityAssignment.findFirst({
    where: { activityId, userId, startedAt: { not: null }, endedAt: { not: null } },
    select: { endedAt: true },
  });
  if (finished?.endedAt && finished.endedAt.getTime() < time.getTime()) {
    await tx.activityPause.create({
      data: { activityId, userId, pausedAt: finished.endedAt, resumedAt: time, reason: ActivityPauseReason.OTRO },
    });
  }
  await tx.activityAssignment.updateMany({ where: { activityId, userId, startedAt: null }, data: { startedAt: time } });
  await tx.activityAssignment.updateMany({ where: { activityId, userId }, data: { endedAt: null } });
  await tx.activityPause.updateMany({ where: { activityId, userId, resumedAt: null }, data: { resumedAt: time } });
}

/** Pausa el tiempo de un tecnico si lo tenia corriendo. */
async function pauseWorkerTimer(
  tx: Tx,
  activityId: string,
  userId: string,
  time: Date,
  reason: ActivityPauseReason,
  automatic: boolean,
): Promise<boolean> {
  const running = await runningWorkerIds(tx, activityId);
  if (!running.includes(userId)) {
    return false;
  }
  await tx.activityPause.create({ data: { activityId, userId, pausedAt: time, reason, automatic } });
  return true;
}

/**
 * Estado de la actividad segun los tiempos: En progreso mientras al menos un
 * tecnico este trabajando; Pausada cuando todos los que la iniciaron estan
 * en pausa.
 */
async function syncRunningStatus(tx: Tx, activityId: string) {
  const activity = await tx.activity.findUnique({
    where: { id: activityId },
    select: { status: true, assignments: { select: { startedAt: true, endedAt: true } } },
  });
  if (!activity || (activity.status !== ActivityStatus.EN_PROGRESO && activity.status !== ActivityStatus.PAUSADA)) {
    return;
  }
  if (!activity.assignments.some((a) => a.startedAt && !a.endedAt)) {
    return;
  }
  const running = await runningWorkerIds(tx, activityId);
  const status = running.length > 0 ? ActivityStatus.EN_PROGRESO : ActivityStatus.PAUSADA;
  if (status !== activity.status) {
    await tx.activity.update({ where: { id: activityId }, data: { status } });
  }
}

/** Un tecnico no suma tiempo en dos actividades a la vez: al iniciar una, se pausa la otra. */
async function autoPauseOtherActivities(tx: Tx, userId: string, exceptActivityId: string, time: Date) {
  const others = await tx.activityAssignment.findMany({
    where: {
      userId,
      activityId: { not: exceptActivityId },
      startedAt: { not: null },
      endedAt: null,
      activity: { status: { in: [ActivityStatus.EN_PROGRESO, ActivityStatus.PAUSADA] } },
    },
    select: { activityId: true },
  });
  for (const other of others) {
    if (await pauseWorkerTimer(tx, other.activityId, userId, time, ActivityPauseReason.OTRA_ACTIVIDAD, true)) {
      await syncRunningStatus(tx, other.activityId);
    }
  }
}

const SKIPPABLE_STATUSES: ActivityStatus[] = [
  ActivityStatus.PENDIENTE,
  ActivityStatus.EN_PROGRESO,
  ActivityStatus.PAUSADA,
  ActivityStatus.RECHAZADA,
];

/**
 * Omitir: el trabajador asignado (o Administrador/Gerente/Supervisor) marca
 * que una actividad no se pudo hacer y por que, para que se reprograme —
 * distinto de cancelarla, que implica que ya no hace falta. Notifica por
 * push a todo Administrador/Gerente/Supervisor (no hay un "supervisor a
 * cargo" de un proyecto puntual en el modelo actual, la gestion es
 * compartida entre todos).
 */
export async function skipActivity(user: AuthUser, activityId: string, input: SkipActivityInput) {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    include: { assignments: true, project: { select: { id: true, name: true } } },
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

  if (!SKIPPABLE_STATUSES.includes(activity.status)) {
    throw ApiError.forbidden(
      ErrorCode.INVALID_STATUS_TRANSITION,
      "Solo se puede omitir una actividad pendiente o en progreso",
    );
  }

  const updated = await prisma.activity.update({
    where: { id: activityId },
    data: {
      status: ActivityStatus.OMITIDA,
      skipReason: input.reason,
      skippedAt: new Date(),
      skippedById: user.id,
    },
    include: activityInclude,
  });

  await notifyManagersOfSkippedActivity(activity.title, activity.project.name, input.reason);

  return updated;
}

async function notifyManagersOfSkippedActivity(activityTitle: string, projectName: string, reason: string) {
  const managers = await prisma.user.findMany({
    where: { role: { in: [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR] }, isActive: true },
    select: { id: true },
  });

  await Promise.all(
    managers.map((manager) =>
      sendPushToUser(manager.id, {
        title: "Actividad omitida",
        body: `"${activityTitle}" (${projectName}) fue omitida: ${reason}`,
      }).catch((error) => {
        console.error(`No se pudo notificar al usuario ${manager.id} de la actividad omitida:`, error);
      }),
    ),
  );
}

export async function assignWorker(activityId: string, userId: string) {
  await ensureActivityExists(activityId);
  await ensureUsersAreFieldWorkers([userId]);

  const existing = await prisma.activityAssignment.findUnique({
    where: { activityId_userId: { activityId, userId } },
  });
  if (existing) {
    throw ApiError.conflict(ErrorCode.ALREADY_ASSIGNED, "El trabajador ya está asignado a esta actividad");
  }

  return prisma.activityAssignment.create({
    data: { activityId, userId },
    include: { user: { select: { id: true, name: true } } },
  });
}

export async function unassignWorker(activityId: string, userId: string) {
  const existing = await prisma.activityAssignment.findUnique({
    where: { activityId_userId: { activityId, userId } },
  });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.ASSIGNMENT_NOT_FOUND, "El trabajador no está asignado a esta actividad");
  }
  await prisma.activityAssignment.delete({ where: { id: existing.id } });
}

async function ensureProjectExists(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) {
    throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
  }
}

async function ensureActivityExists(activityId: string) {
  const activity = await prisma.activity.findUnique({ where: { id: activityId }, select: { id: true } });
  if (!activity) {
    throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Actividad no encontrada");
  }
}

async function ensureUsersAreFieldWorkers(userIds: string[]) {
  // Se puede asignar a cualquier persona activa (tecnicos, supervisor, jefe,
  // administracion): tambien atienden emergencias o tienen reuniones.
  const users = await prisma.user.findMany({ where: { id: { in: userIds } } });
  if (users.length !== userIds.length) {
    throw ApiError.badRequest(ErrorCode.USER_NOT_FOUND, "Alguno de los usuarios a asignar no existe");
  }
  const invalid = users.find((u) => !u.isActive);
  if (invalid) {
    throw ApiError.badRequest(ErrorCode.USER_NOT_FIELD_WORKER, `El usuario ${invalid.name} no esta activo`);
  }
}
