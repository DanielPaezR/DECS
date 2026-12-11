import { Role, ToolIncidentType } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { TOOL_INCIDENT_PHOTOS_FOLDER, uploadImage } from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { notifyInventoryRoles, sendPushToUser } from "../../utils/push";
import type {
  CreateToolIncidentReportInput,
  ListToolIncidentReportsQuery,
  ResolveToolIncidentReportInput,
} from "./tool-incident-reports.validators";

type AuthUser = { id: string; role: Role };

// Quien puede reportar a nombre de otro (ademas del propio trabajador que
// tiene la herramienta a cargo) — mismo criterio que "omitir actividad":
// el dueño del recurso, o gestion.
const OVERRIDE_ROLES: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR, Role.MERCADERISTA];

const toolIncidentReportInclude = {
  reportedBy: { select: { id: true, name: true } },
  toolAssignment: {
    select: {
      id: true,
      item: { select: { id: true, name: true } },
      user: { select: { id: true, name: true } },
      vehicle: { select: { id: true, plate: true, assignedTo: { select: { id: true, name: true } } } },
    },
  },
} as const;

async function getReportOrThrow(reportId: string) {
  const report = await prisma.toolIncidentReport.findUnique({ where: { id: reportId } });
  if (!report) {
    throw ApiError.notFound(ErrorCode.TOOL_INCIDENT_REPORT_NOT_FOUND, "Reporte no encontrado");
  }
  return report;
}

export async function listToolIncidentReports(filters: ListToolIncidentReportsQuery) {
  return prisma.toolIncidentReport.findMany({
    where: {
      ...(filters.status === "PENDIENTE" ? { resolvedAt: null } : {}),
      ...(filters.status === "RESUELTO" ? { resolvedAt: { not: null } } : {}),
    },
    include: toolIncidentReportInclude,
    orderBy: { reportedAt: "asc" },
  });
}

export async function createToolIncidentReport(
  user: AuthUser,
  input: CreateToolIncidentReportInput,
  photo?: Express.Multer.File,
) {
  if (input.type === ToolIncidentType.DANIO && !photo) {
    throw ApiError.badRequest(ErrorCode.IMAGE_REQUIRED, "Toma una foto de la herramienta dañada");
  }
  const assignment = await prisma.toolAssignment.findUnique({ where: { id: input.toolAssignmentId } });
  if (!assignment) {
    throw ApiError.notFound(ErrorCode.TOOL_ASSIGNMENT_NOT_FOUND, "Asignación de herramienta no encontrada");
  }

  // La tiene a su nombre, o esta en una Ban a su cargo (todo es "su Ban").
  const vehicle = assignment.vehicleId
    ? await prisma.vehicle.findUnique({ where: { id: assignment.vehicleId }, select: { assignedToId: true } })
    : null;
  const isHolder = assignment.userId === user.id || (vehicle !== null && vehicle.assignedToId === user.id);
  if (!isHolder && !OVERRIDE_ROLES.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.TOOL_NOT_ASSIGNED_TO_YOU, "Esta herramienta no está a tu cargo");
  }

  // Se sube despues de validar todo: no se gasta una subida si el reporte no va.
  const uploaded = photo ? await uploadImage(photo.buffer, { folder: TOOL_INCIDENT_PHOTOS_FOLDER }) : null;

  const created = await prisma.toolIncidentReport.create({
    data: {
      toolAssignmentId: input.toolAssignmentId,
      reportedById: user.id,
      type: input.type,
      description: input.description,
      photoUrl: uploaded?.url,
      photoPublicId: uploaded?.publicId,
    },
    include: toolIncidentReportInclude,
  });

  notifyInventoryRoles({
    title: created.type === "PERDIDA" ? "Herramienta perdida" : "Herramienta dañada",
    body: `${created.reportedBy.name}: ${created.toolAssignment.item.name}`,
    url: "/tool-incidents",
  }).catch((error) => {
    console.error(`No se pudo notificar el reporte de herramienta ${created.id}:`, error);
  });

  return created;
}

export async function resolveToolIncidentReport(reportId: string, input: ResolveToolIncidentReportInput) {
  const existing = await getReportOrThrow(reportId);
  if (existing.resolvedAt) {
    throw ApiError.forbidden(ErrorCode.TOOL_INCIDENT_ALREADY_RESOLVED, "Este reporte ya fue resuelto");
  }

  const resolved = await prisma.toolIncidentReport.update({
    where: { id: reportId },
    data: { resolvedAt: new Date(), resolutionNote: input.resolutionNote },
    include: toolIncidentReportInclude,
  });

  sendPushToUser(resolved.reportedById, {
    title: "Reporte de herramienta atendido",
    body: resolved.toolAssignment.item.name,
    url: "/my-vehicle/materials",
  }).catch((error) => {
    console.error(`No se pudo notificar al usuario ${resolved.reportedById} de la resolucion:`, error);
  });

  return resolved;
}
