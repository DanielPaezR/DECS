import { ActivityStatus, EvidenceStatus, MediaType, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import {
  deleteImage,
  ensureMediaWithinSizeLimit,
  EVIDENCES_FOLDER,
  findUploadedVideo,
  isVideoMimeType,
  signDirectVideoUpload,
  uploadImage,
} from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { sendPushToUser } from "../../utils/push";
import { syncActivityAfterEvidenceReview, updateActivityStatus } from "../activities/activities.service";

type AuthUser = { id: string; role: Role };

// Ver comentario equivalente en activities.service.ts: ensureActivityAccess
// no tiene authorize() a nivel de ruta, asi que el chequeo de rol tiene que
// ser explicito aca para no dejar pasar por descarte a un rol nuevo.
const MANAGERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];
// GERENTE tiene el mismo acceso que ADMINISTRADOR (antiguo JEFE) en todo lo
// existente, incluido borrar la evidencia de cualquiera.
const ADMIN_ROLES: Role[] = [Role.ADMINISTRADOR, Role.GERENTE];

const evidenceInclude = {
  uploadedBy: { select: { id: true, name: true } },
  reviewedBy: { select: { id: true, name: true } },
} as const;

async function ensureActivityAccess(user: AuthUser, activityId: string) {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    include: { assignments: true, project: { select: { name: true } } },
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

  return activity;
}

/** Subir evidencia: el asignado (tecnico o jefe) siempre; alguien de gestion
 * que no esta en la actividad, solo Administrador/Gerente (ayudan a cargar lo
 * que el tecnico mando por fuera de la app). */
async function ensureUploadAccess(user: AuthUser, activityId: string) {
  const activity = await ensureActivityAccess(user, activityId);
  const isAssigned = activity.assignments.some((a) => a.userId === user.id);
  if (!isAssigned && user.role !== Role.ADMINISTRADOR && user.role !== Role.GERENTE) {
    throw ApiError.forbidden(ErrorCode.ACTIVITY_NOT_ASSIGNED, "No tienes esta actividad asignada");
  }
  return activity;
}

export async function listForActivity(user: AuthUser, activityId: string) {
  await ensureActivityAccess(user, activityId);

  return prisma.evidence.findMany({
    where: { activityId },
    include: evidenceInclude,
    orderBy: { createdAt: "desc" },
  });
}

/** Listado global para Administrador/Gerente/Supervisor: base de la cola de revisión y del dashboard. */
export async function listEvidences(filters: {
  status?: EvidenceStatus;
  projectId?: string;
  activityId?: string;
}) {
  return prisma.evidence.findMany({
    where: {
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.activityId ? { activityId: filters.activityId } : {}),
      ...(filters.projectId ? { activity: { projectId: filters.projectId } } : {}),
    },
    include: {
      ...evidenceInclude,
      activity: {
        select: { id: true, title: true, projectId: true, project: { select: { id: true, name: true } } },
      },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function uploadEvidence(
  user: AuthUser,
  activityId: string,
  file: Express.Multer.File,
  description?: string,
  clientUploadId?: string,
) {
  const activity = await ensureUploadAccess(user, activityId);
  const repeated = await findByClientUploadId(activityId, clientUploadId);
  if (repeated) {
    return repeated;
  }
  ensureMediaWithinSizeLimit(file);

  const isVideo = isVideoMimeType(file.mimetype);
  const uploaded = await uploadImage(file.buffer, {
    folder: EVIDENCES_FOLDER,
    resourceType: isVideo ? "video" : "image",
  });

  const evidence = await prisma.evidence.create({
    data: {
      activityId,
      uploadedById: user.id,
      imageUrl: uploaded.url,
      imagePublicId: uploaded.publicId,
      mediaType: isVideo ? MediaType.VIDEO : MediaType.IMAGEN,
      description,
      clientUploadId,
    },
    include: evidenceInclude,
  });

  // Fire-and-forget, mismo criterio que emergencies.service.ts::assignWorker:
  // subir una evidencia debe sentirse rapido para el trabajador en el
  // campo, no esperar el push de cada manager antes de responder.
  notifyManagersOfNewEvidence(activity.title, activity.project.name).catch((error) => {
    console.error(`No se pudo notificar la nueva evidencia de la actividad ${activityId}:`, error);
  });

  return evidence;
}

/** Evidencia que ya se guardo con este id de la cola del telefono, si hay. */
async function findByClientUploadId(activityId: string, clientUploadId?: string) {
  if (!clientUploadId) {
    return null;
  }
  return prisma.evidence.findFirst({ where: { activityId, clientUploadId }, include: evidenceInclude });
}

/**
 * "Es la ultima evidencia": la actividad queda terminada a la hora en que el
 * tecnico la mando, sin esperar a que gestion la revise (ver
 * activities.service statusWhenWorkerFinishes). Si ya estaba terminada no
 * se toca (ej. reintento de la misma subida).
 */
export async function finishActivityWithEvidence(user: AuthUser, activityId: string, finishedAt?: Date) {
  const current = await prisma.activity.findUnique({ where: { id: activityId }, select: { status: true } });
  if (
    !current ||
    current.status === ActivityStatus.EN_REVISION ||
    current.status === ActivityStatus.COMPLETADA ||
    current.status === ActivityStatus.CANCELADA
  ) {
    return null;
  }
  return updateActivityStatus(user, activityId, ActivityStatus.EN_REVISION, finishedAt);
}

/** Firma para subir un video de evidencia directo a Cloudinary (ver signDirectVideoUpload). */
export async function signEvidenceVideoUpload(user: AuthUser, activityId: string) {
  await ensureUploadAccess(user, activityId);
  return signDirectVideoUpload(EVIDENCES_FOLDER);
}

/** Registra como evidencia un video que el telefono ya subio directo a
 * Cloudinary. Solo se acepta algo dentro de la carpeta de evidencias y que
 * Cloudinary confirme que existe. */
export async function registerUploadedEvidenceVideo(
  user: AuthUser,
  activityId: string,
  publicId: string,
  description?: string,
  clientUploadId?: string,
) {
  const activity = await ensureUploadAccess(user, activityId);
  if (!publicId.startsWith(`${EVIDENCES_FOLDER}/`)) {
    throw ApiError.badRequest(ErrorCode.UPLOAD_ERROR, "El video no corresponde a una evidencia");
  }
  const repeated = await findByClientUploadId(activityId, clientUploadId);
  if (repeated) {
    // El mismo archivo se volvio a subir entero tras cerrar la app: se
    // conserva la evidencia que ya estaba y se borra la copia nueva.
    if (repeated.imagePublicId !== publicId) {
      deleteImage(publicId, "video").catch(() => undefined);
    }
    return repeated;
  }
  const existing = await prisma.evidence.findFirst({ where: { imagePublicId: publicId }, include: evidenceInclude });
  if (existing) {
    // Reintento del mismo registro (se corto la señal justo despues de subir).
    return existing;
  }
  const uploaded = await findUploadedVideo(publicId);
  if (!uploaded) {
    throw ApiError.badRequest(ErrorCode.UPLOAD_ERROR, "No se encontró el video subido");
  }

  const evidence = await prisma.evidence.create({
    data: {
      activityId,
      uploadedById: user.id,
      imageUrl: uploaded.url,
      imagePublicId: uploaded.publicId,
      mediaType: MediaType.VIDEO,
      description,
      clientUploadId,
    },
    include: evidenceInclude,
  });

  notifyManagersOfNewEvidence(activity.title, activity.project.name).catch((error) => {
    console.error(`No se pudo notificar la nueva evidencia de la actividad ${activityId}:`, error);
  });

  return evidence;
}

async function notifyManagersOfNewEvidence(activityTitle: string, projectName: string) {
  const managers = await prisma.user.findMany({
    where: { role: { in: [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR] }, isActive: true },
    select: { id: true },
  });

  await Promise.all(
    managers.map((manager) =>
      sendPushToUser(manager.id, {
        title: "Nueva evidencia pendiente de revisión",
        body: `${activityTitle} — ${projectName}`,
        url: "/evidences",
      }).catch((error) => {
        console.error(`No se pudo notificar al usuario ${manager.id} de la nueva evidencia:`, error);
      }),
    ),
  );
}

export async function reviewEvidence(
  reviewer: AuthUser,
  evidenceId: string,
  status: EvidenceStatus,
  reviewComment?: string,
) {
  const evidence = await prisma.evidence.findUnique({
    where: { id: evidenceId },
    include: { activity: { select: { title: true } } },
  });
  if (!evidence) {
    throw ApiError.notFound(ErrorCode.EVIDENCE_NOT_FOUND, "Evidencia no encontrada");
  }

  const updated = await prisma.evidence.update({
    where: { id: evidenceId },
    data: {
      status,
      reviewComment,
      reviewedById: reviewer.id,
      reviewedAt: new Date(),
    },
    include: evidenceInclude,
  });

  // La actividad "por revisar" pasa a realizada o rechazada segun la revision.
  await syncActivityAfterEvidenceReview(evidence.activityId, status);

  // Fire-and-forget, mismo criterio que notifyManagersOfNewEvidence arriba.
  const statusLabel = status === EvidenceStatus.APROBADA ? "aprobada" : "rechazada";
  sendPushToUser(evidence.uploadedById, {
    title: `Tu evidencia fue ${statusLabel}`,
    body: reviewComment ? `"${evidence.activity.title}" — ${reviewComment}` : `"${evidence.activity.title}"`,
    url: "/agenda",
  }).catch((error) => {
    console.error(`No se pudo notificar al usuario ${evidence.uploadedById} de la revision de su evidencia:`, error);
  });

  return updated;
}

/** El autor puede borrar su evidencia solo mientras siga PENDIENTE; Administrador/Gerente pueden borrar cualquiera. */
export async function deleteEvidence(user: AuthUser, evidenceId: string) {
  const evidence = await prisma.evidence.findUnique({ where: { id: evidenceId } });
  if (!evidence) {
    throw ApiError.notFound(ErrorCode.EVIDENCE_NOT_FOUND, "Evidencia no encontrada");
  }

  const isOwnPending = evidence.uploadedById === user.id && evidence.status === EvidenceStatus.PENDIENTE;
  if (!ADMIN_ROLES.includes(user.role) && !isOwnPending) {
    throw ApiError.forbidden(ErrorCode.EVIDENCE_DELETE_FORBIDDEN, "No puedes eliminar esta evidencia");
  }

  await prisma.evidence.delete({ where: { id: evidenceId } });

  if (evidence.imagePublicId) {
    // Best-effort: la fila ya se borro (fuente de verdad), asi que un fallo
    // limpiando Cloudinary no debe tumbar la respuesta. Evidencias sembradas
    // antes de esta migracion no tienen imagePublicId, no hay nada que borrar ahi.
    try {
      await deleteImage(evidence.imagePublicId, evidence.mediaType === MediaType.VIDEO ? "video" : "image");
    } catch (error) {
      console.error(`No se pudo borrar la imagen de Cloudinary (public_id ${evidence.imagePublicId}):`, error);
    }
  }
}

/** Liberar espacio: borra de la app el archivo (foto o video) de evidencias
 * YA APROBADAS -- se espera que antes se hayan descargado. Queda el registro
 * de la entrega (quien, cuando, descripcion, quien la aprobo). Supervisor,
 * Administrador y Gerente (los que aprueban). Devuelve cuantas se liberaron. */
export async function purgeEvidenceMedia(user: AuthUser, evidenceIds: string[]): Promise<{ purged: number }> {
  if (!MANAGERS.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.EVIDENCE_DELETE_FORBIDDEN, "No puedes eliminar archivos de evidencias");
  }
  const evidences = await prisma.evidence.findMany({
    where: { id: { in: evidenceIds }, status: EvidenceStatus.APROBADA, mediaDeletedAt: null },
  });
  let purged = 0;
  for (const evidence of evidences) {
    if (evidence.imagePublicId) {
      try {
        await deleteImage(evidence.imagePublicId, evidence.mediaType === MediaType.VIDEO ? "video" : "image");
      } catch (error) {
        // Si Cloudinary falla no se marca: se puede reintentar despues.
        console.error(`No se pudo borrar el archivo de la evidencia ${evidence.id}:`, error);
        continue;
      }
    }
    await prisma.evidence.update({
      where: { id: evidence.id },
      data: { imageUrl: "", imagePublicId: null, mediaDeletedAt: new Date() },
    });
    purged += 1;
  }
  return { purged };
}
