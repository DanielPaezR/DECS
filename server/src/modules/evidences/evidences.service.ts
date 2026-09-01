import { EvidenceStatus, MediaType, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import {
  buildSignedDeliveryUrl,
  deleteImage,
  ensureMediaWithinSizeLimit,
  EVIDENCES_FOLDER,
  isVideoMimeType,
  SIGNED_URL_DURATION_SECONDS,
  uploadImage,
} from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { sendPushToUser } from "../../utils/push";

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

/**
 * Reemplaza imageUrl por una URL firmada fresca antes de devolver la
 * evidencia en cualquier response — la fila en base ya no sirve el archivo
 * directo (access_mode: authenticated, ver uploadEvidence/storage.ts), asi
 * que el valor persistido es solo referencia. Evidencias sin imagePublicId
 * (sembradas antes de la migracion a Cloudinary) conservan su imageUrl tal
 * cual: nunca se subieron como authenticated, siguen siendo publicas.
 */
function withSignedUrl<T extends { imageUrl: string; imagePublicId: string | null; mediaType: MediaType | null }>(
  evidence: T,
): T {
  if (!evidence.imagePublicId) {
    return evidence;
  }
  return {
    ...evidence,
    imageUrl: buildSignedDeliveryUrl(
      evidence.imagePublicId,
      evidence.mediaType === MediaType.VIDEO ? "video" : "image",
      SIGNED_URL_DURATION_SECONDS.evidence,
    ),
  };
}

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

export async function listForActivity(user: AuthUser, activityId: string) {
  await ensureActivityAccess(user, activityId);

  const evidences = await prisma.evidence.findMany({
    where: { activityId },
    include: evidenceInclude,
    orderBy: { createdAt: "desc" },
  });

  return evidences.map(withSignedUrl);
}

/** Listado global para Administrador/Gerente/Supervisor: base de la cola de revisión y del dashboard. */
export async function listEvidences(filters: {
  status?: EvidenceStatus;
  projectId?: string;
  activityId?: string;
}) {
  const evidences = await prisma.evidence.findMany({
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

  return evidences.map(withSignedUrl);
}

export async function uploadEvidence(
  user: AuthUser,
  activityId: string,
  file: Express.Multer.File,
  description?: string,
) {
  const activity = await ensureActivityAccess(user, activityId);
  ensureMediaWithinSizeLimit(file);

  const isVideo = isVideoMimeType(file.mimetype);
  const uploaded = await uploadImage(file.buffer, {
    folder: EVIDENCES_FOLDER,
    resourceType: isVideo ? "video" : "image",
    authenticated: true,
  });

  const evidence = await prisma.evidence.create({
    data: {
      activityId,
      uploadedById: user.id,
      imageUrl: uploaded.url,
      imagePublicId: uploaded.publicId,
      mediaType: isVideo ? MediaType.VIDEO : MediaType.IMAGEN,
      description,
    },
    include: evidenceInclude,
  });

  // Fire-and-forget, mismo criterio que emergencies.service.ts::assignWorker:
  // subir una evidencia debe sentirse rapido para el trabajador en el
  // campo, no esperar el push de cada manager antes de responder.
  notifyManagersOfNewEvidence(activity.title, activity.project.name).catch((error) => {
    console.error(`No se pudo notificar la nueva evidencia de la actividad ${activityId}:`, error);
  });

  return withSignedUrl(evidence);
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

  // Fire-and-forget, mismo criterio que notifyManagersOfNewEvidence arriba.
  const statusLabel = status === EvidenceStatus.APROBADA ? "aprobada" : "rechazada";
  sendPushToUser(evidence.uploadedById, {
    title: `Tu evidencia fue ${statusLabel}`,
    body: reviewComment ? `"${evidence.activity.title}" — ${reviewComment}` : `"${evidence.activity.title}"`,
    url: "/agenda",
  }).catch((error) => {
    console.error(`No se pudo notificar al usuario ${evidence.uploadedById} de la revision de su evidencia:`, error);
  });

  return withSignedUrl(updated);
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
