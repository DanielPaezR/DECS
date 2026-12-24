import { ActivityStatus, EmergencyStatus, Prisma, ProjectStatus } from "@prisma/client";
import { prisma } from "../../config/prisma";

type Db = Prisma.TransactionClient | typeof prisma;

// Proyecto al que van las actividades de emergencias que no tienen proyecto
// (toda actividad cuelga de uno). Se crea solo la primera vez.
export const EMERGENCIES_PROJECT_NAME = "Emergencias";

async function emergenciesProjectId(db: Db, createdById: string) {
  const existing = await db.project.findFirst({
    where: { name: EMERGENCIES_PROJECT_NAME },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (existing) {
    return existing.id;
  }
  const created = await db.project.create({
    data: {
      name: EMERGENCIES_PROJECT_NAME,
      description: "Emergencias que no son de un proyecto",
      status: ProjectStatus.EN_PROGRESO,
      createdById,
    },
    select: { id: true },
  });
  return created.id;
}

function activityDescription(emergency: { description: string; locationMapsUrl: string | null }) {
  return emergency.locationMapsUrl ? `${emergency.description}\n${emergency.locationMapsUrl}` : emergency.description;
}

/**
 * Deja la emergencia con su actividad y con todos sus asignados tambien
 * asignados a la actividad. Si ya la tenia, solo agrega los que falten.
 */
export async function ensureEmergencyActivity(db: Db, emergencyId: string) {
  const emergency = await db.emergency.findUniqueOrThrow({
    where: { id: emergencyId },
    include: { assignments: { select: { userId: true } } },
  });
  const userIds = emergency.assignments.map((assignment) => assignment.userId);

  if (emergency.activityId) {
    if (userIds.length > 0) {
      await db.activityAssignment.createMany({
        data: userIds.map((userId) => ({ activityId: emergency.activityId as string, userId })),
        skipDuplicates: true,
      });
    }
    return emergency.activityId;
  }

  const projectId = emergency.projectId ?? (await emergenciesProjectId(db, emergency.reportedById));
  const activity = await db.activity.create({
    data: {
      projectId,
      title: `Emergencia: ${emergency.title}`,
      description: activityDescription(emergency),
      scheduledDate: emergency.scheduledAt ?? new Date(),
      assignments: userIds.length > 0 ? { create: userIds.map((userId) => ({ userId })) } : undefined,
    },
    select: { id: true },
  });
  await db.emergency.update({ where: { id: emergencyId }, data: { activityId: activity.id } });
  return activity.id;
}

/** Pasa a la actividad los cambios de titulo, descripcion, fecha o proyecto de la emergencia. */
export async function syncActivityFromEmergency(emergencyId: string) {
  const emergency = await prisma.emergency.findUnique({ where: { id: emergencyId } });
  if (!emergency?.activityId) {
    return;
  }
  await prisma.activity.update({
    where: { id: emergency.activityId },
    data: {
      title: `Emergencia: ${emergency.title}`,
      description: activityDescription(emergency),
      ...(emergency.scheduledAt ? { scheduledDate: emergency.scheduledAt } : {}),
      ...(emergency.projectId ? { projectId: emergency.projectId } : {}),
    },
  });
}

const WORKING_STATUSES: ActivityStatus[] = [
  ActivityStatus.EN_PROGRESO,
  ActivityStatus.PAUSADA,
  ActivityStatus.EN_REVISION,
  ActivityStatus.RECHAZADA,
];

/**
 * El estado de la emergencia sigue al de su actividad: cuando el tecnico la
 * inicia queda En progreso, y cuando la actividad queda Realizada (evidencias
 * aprobadas) la emergencia queda Resuelta.
 */
export async function syncEmergencyFromActivity(activityId: string) {
  const emergency = await prisma.emergency.findUnique({
    where: { activityId },
    select: { id: true, status: true, activity: { select: { status: true } } },
  });
  if (!emergency?.activity || emergency.status === EmergencyStatus.RESUELTA) {
    return;
  }
  const activityStatus = emergency.activity.status;
  if (activityStatus === ActivityStatus.COMPLETADA) {
    await prisma.emergency.update({
      where: { id: emergency.id },
      data: { status: EmergencyStatus.RESUELTA, resolvedAt: new Date() },
    });
  } else if (WORKING_STATUSES.includes(activityStatus) && emergency.status !== EmergencyStatus.EN_PROGRESO) {
    await prisma.emergency.update({ where: { id: emergency.id }, data: { status: EmergencyStatus.EN_PROGRESO } });
  }
}

/** Emergencias ya asignadas antes de esto, sin actividad: se les crea ahora. */
export async function backfillEmergencyActivities(where: Prisma.EmergencyWhereInput) {
  const missing = await prisma.emergency.findMany({
    where: {
      ...where,
      activityId: null,
      status: { not: EmergencyStatus.RESUELTA },
      assignments: { some: {} },
    },
    select: { id: true },
  });
  for (const emergency of missing) {
    await prisma.$transaction((tx) => ensureEmergencyActivity(tx, emergency.id));
  }
}
