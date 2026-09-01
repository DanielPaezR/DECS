import { InventoryItemType, Role, ToolTransferStatus } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import type {
  CreateToolAssignmentInput,
  CreateToolTransferRequestInput,
  ListToolAssignmentsQuery,
  ResolveToolTransferRequestInput,
} from "./tool-assignments.validators";

type AuthUser = { id: string; role: Role };

const toolAssignmentInclude = {
  item: { select: { id: true, name: true, unit: true, type: true } },
  user: { select: { id: true, name: true } },
  // Solo puede haber una PENDIENTE a la vez por asignacion (ver
  // requestToolTransfer), asi que el array siempre trae 0 o 1 elemento —
  // se aplana a un solo campo en serializeAssignment para el cliente.
  transferRequests: {
    where: { status: ToolTransferStatus.PENDIENTE },
    select: { id: true, toUserId: true, toUser: { select: { id: true, name: true } }, requestedAt: true },
  },
} as const;

const toolTransferRequestInclude = {
  toolAssignment: {
    select: { id: true, returnedAt: true, item: { select: { id: true, name: true, unit: true, type: true } } },
  },
  fromUser: { select: { id: true, name: true } },
  toUser: { select: { id: true, name: true } },
} as const;

type AssignmentWithTransfers = { transferRequests: unknown[] } & Record<string, unknown>;

function serializeAssignment<T extends AssignmentWithTransfers>(assignment: T) {
  const { transferRequests, ...rest } = assignment;
  return { ...rest, pendingTransferRequest: transferRequests[0] ?? null };
}

async function getAssignmentOrThrow(assignmentId: string) {
  const assignment = await prisma.toolAssignment.findUnique({ where: { id: assignmentId } });
  if (!assignment) {
    throw ApiError.notFound(ErrorCode.TOOL_ASSIGNMENT_NOT_FOUND, "Asignación de herramienta no encontrada");
  }
  return assignment;
}

async function getTransferRequestOrThrow(requestId: string) {
  const request = await prisma.toolTransferRequest.findUnique({ where: { id: requestId } });
  if (!request) {
    throw ApiError.notFound(ErrorCode.TOOL_TRANSFER_REQUEST_NOT_FOUND, "Solicitud de transferencia no encontrada");
  }
  return request;
}

export async function listToolAssignments(filters: ListToolAssignmentsQuery) {
  const assignments = await prisma.toolAssignment.findMany({
    where: {
      ...(filters.userId ? { userId: filters.userId } : {}),
      ...(filters.active === undefined ? {} : { returnedAt: filters.active ? null : { not: null } }),
    },
    include: toolAssignmentInclude,
    orderBy: { assignedAt: "desc" },
  });
  return assignments.map(serializeAssignment);
}

export async function createToolAssignment(input: CreateToolAssignmentInput) {
  const item = await prisma.inventoryItem.findUnique({ where: { id: input.itemId } });
  if (!item) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }
  if (item.type !== InventoryItemType.HERRAMIENTA) {
    throw ApiError.badRequest(ErrorCode.ITEM_NOT_A_TOOL, "Solo se pueden asignar ítems de tipo herramienta");
  }

  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!user) {
    throw ApiError.badRequest(ErrorCode.USER_NOT_FOUND, "El usuario a asignar no existe");
  }
  if (user.role !== Role.TRABAJADOR_CAMPO) {
    throw ApiError.badRequest(ErrorCode.USER_NOT_FIELD_WORKER, `El usuario ${user.name} no es un Trabajador de Campo`);
  }

  // Una herramienta fisica no puede estar "a cargo" de dos personas a la vez
  // -- sin este chequeo se podia crear una segunda asignacion activa para el
  // mismo item mientras la primera seguia sin devolver, dejando la
  // responsabilidad de esa herramienta ambigua entre dos trabajadores.
  const activeAssignment = await prisma.toolAssignment.findFirst({
    where: { itemId: input.itemId, returnedAt: null },
  });
  if (activeAssignment) {
    throw ApiError.conflict(
      ErrorCode.TOOL_ALREADY_ASSIGNED,
      "Esta herramienta ya está asignada a otro trabajador — debe devolverse antes de reasignarla",
    );
  }

  const created = await prisma.toolAssignment.create({
    data: { itemId: input.itemId, userId: input.userId, condition: input.condition },
    include: toolAssignmentInclude,
  });
  return serializeAssignment(created);
}

export async function returnToolAssignment(assignmentId: string) {
  const existing = await getAssignmentOrThrow(assignmentId);
  if (existing.returnedAt) {
    throw ApiError.forbidden(ErrorCode.TOOL_ASSIGNMENT_ALREADY_RETURNED, "Esta herramienta ya fue devuelta");
  }

  const updated = await prisma.toolAssignment.update({
    where: { id: assignmentId },
    data: { returnedAt: new Date() },
    include: toolAssignmentInclude,
  });
  return serializeAssignment(updated);
}

export async function requestToolTransfer(user: AuthUser, assignmentId: string, input: CreateToolTransferRequestInput) {
  const assignment = await getAssignmentOrThrow(assignmentId);

  // Mismo criterio que ensureVehicleAccess/createToolIncidentReport: solo el
  // dueño real de la asignacion puede iniciar la transferencia.
  if (assignment.userId !== user.id) {
    throw ApiError.forbidden(ErrorCode.TOOL_NOT_ASSIGNED_TO_YOU, "Esta herramienta no está a tu cargo");
  }
  if (assignment.returnedAt) {
    throw ApiError.forbidden(ErrorCode.TOOL_ASSIGNMENT_ALREADY_RETURNED, "Esta herramienta ya fue devuelta");
  }
  if (input.toUserId === user.id) {
    throw ApiError.badRequest(ErrorCode.TOOL_TRANSFER_TARGET_SAME_USER, "No puedes transferirte una herramienta a ti mismo");
  }

  const targetUser = await prisma.user.findUnique({ where: { id: input.toUserId } });
  if (!targetUser) {
    throw ApiError.badRequest(ErrorCode.USER_NOT_FOUND, "El usuario destino no existe");
  }
  if (targetUser.role !== Role.TRABAJADOR_CAMPO) {
    throw ApiError.badRequest(ErrorCode.USER_NOT_FIELD_WORKER, `El usuario ${targetUser.name} no es un Trabajador de Campo`);
  }

  const existingPending = await prisma.toolTransferRequest.findFirst({
    where: { toolAssignmentId: assignmentId, status: ToolTransferStatus.PENDIENTE },
  });
  if (existingPending) {
    throw ApiError.forbidden(
      ErrorCode.TOOL_TRANSFER_REQUEST_ALREADY_PENDING,
      "Ya hay una solicitud de transferencia pendiente para esta herramienta",
    );
  }

  return prisma.toolTransferRequest.create({
    data: { toolAssignmentId: assignmentId, fromUserId: user.id, toUserId: input.toUserId },
    include: toolTransferRequestInclude,
  });
}

export async function listMyToolTransferRequests(userId: string) {
  return prisma.toolTransferRequest.findMany({
    where: { OR: [{ fromUserId: userId }, { toUserId: userId }] },
    include: toolTransferRequestInclude,
    orderBy: { requestedAt: "desc" },
  });
}

export async function resolveToolTransferRequest(
  user: AuthUser,
  requestId: string,
  input: ResolveToolTransferRequestInput,
) {
  const existing = await getTransferRequestOrThrow(requestId);

  // Solo quien recibe la herramienta decide — ni siquiera gestion de
  // inventario, es una decision de aceptar responsabilidad personal.
  if (existing.toUserId !== user.id) {
    throw ApiError.forbidden(
      ErrorCode.TOOL_TRANSFER_NOT_YOURS_TO_RESOLVE,
      "Solo quien recibe la herramienta puede aprobar o rechazar esta solicitud",
    );
  }
  if (existing.status !== ToolTransferStatus.PENDIENTE) {
    throw ApiError.forbidden(ErrorCode.TOOL_TRANSFER_REQUEST_ALREADY_RESOLVED, "Esta solicitud ya fue resuelta");
  }

  if (!input.approved) {
    return prisma.toolTransferRequest.update({
      where: { id: requestId },
      data: { status: ToolTransferStatus.RECHAZADA, resolvedAt: new Date(), resolutionNote: input.note },
      include: toolTransferRequestInclude,
    });
  }

  // Misma forma atomica que resolveMaterialRequest/asignacion de emergencia:
  // cerrar la asignacion original y crear la nueva dentro de una sola
  // transaccion, junto con marcar la solicitud como resuelta.
  return prisma.$transaction(async (tx) => {
    const assignment = await tx.toolAssignment.findUnique({ where: { id: existing.toolAssignmentId } });
    if (!assignment || assignment.returnedAt) {
      throw ApiError.forbidden(ErrorCode.TOOL_ASSIGNMENT_ALREADY_RETURNED, "Esta herramienta ya fue devuelta");
    }

    await tx.toolAssignment.update({ where: { id: assignment.id }, data: { returnedAt: new Date() } });

    await tx.toolAssignment.create({
      data: { itemId: assignment.itemId, userId: existing.toUserId, condition: assignment.condition },
    });

    return tx.toolTransferRequest.update({
      where: { id: requestId },
      data: { status: ToolTransferStatus.APROBADA, resolvedAt: new Date(), resolutionNote: input.note },
      include: toolTransferRequestInclude,
    });
  });
}
