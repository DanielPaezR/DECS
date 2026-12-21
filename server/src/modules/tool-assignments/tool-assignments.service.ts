import { InventoryItemType, Role, ToolTransferStatus } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { INVENTORY_ROLES } from "../../middleware/auth.middleware";
import { notifyInventoryRoles, sendPushToUser } from "../../utils/push";
import type {
  CreateToolAssignmentInput,
  CreateToolTransferRequestInput,
  ListToolAssignmentsQuery,
  ResolveToolTransferRequestInput,
} from "./tool-assignments.validators";
import { INVENTORY_HOLDER_ROLES } from "../stock/holders";

type AuthUser = { id: string; role: Role };

const vehicleSelect = { id: true, plate: true, brand: true, model: true } as const;

const toolAssignmentInclude = {
  item: { select: { id: true, name: true, unit: true, type: true, photoUrl: true } },
  user: { select: { id: true, name: true } },
  vehicle: { select: vehicleSelect },
  // Solo puede haber una PENDIENTE a la vez por asignacion (ver
  // requestToolTransfer), asi que el array siempre trae 0 o 1 elemento —
  // se aplana a un solo campo en serializeAssignment para el cliente.
  transferRequests: {
    where: { status: ToolTransferStatus.PENDIENTE },
    select: {
      id: true,
      toUserId: true,
      toUser: { select: { id: true, name: true } },
      toVehicleId: true,
      toVehicle: { select: vehicleSelect },
      requestedAt: true,
    },
  },
} as const;

const toolTransferRequestInclude = {
  toolAssignment: {
    select: { id: true, returnedAt: true, item: { select: { id: true, name: true, unit: true, type: true, photoUrl: true } } },
  },
  fromUser: { select: { id: true, name: true } },
  fromVehicle: { select: vehicleSelect },
  toUser: { select: { id: true, name: true } },
  toVehicle: { select: vehicleSelect },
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

async function getVehicleOrThrow(vehicleId: string) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!vehicle) {
    throw ApiError.notFound(ErrorCode.VEHICLE_NOT_FOUND, "Vehículo no encontrado");
  }
  return vehicle;
}

export async function listToolAssignments(filters: ListToolAssignmentsQuery) {
  const assignments = await prisma.toolAssignment.findMany({
    where: {
      ...(filters.userId ? { userId: filters.userId } : {}),
      ...(filters.vehicleId ? { vehicleId: filters.vehicleId } : {}),
      ...(filters.itemId ? { itemId: filters.itemId } : {}),
      ...(filters.active === undefined ? {} : { returnedAt: filters.active ? null : { not: null } }),
    },
    include: toolAssignmentInclude,
    orderBy: { assignedAt: "desc" },
  });
  return assignments.map(serializeAssignment);
}

/**
 * "Mi Ban" (trabajador con un vehiculo a cargo) o gestion de inventario --
 * mismo criterio de acceso que fuel-requests/vehicles (dueño del vehiculo o
 * gestion), sin authorize a nivel de ruta. A diferencia de
 * listToolAssignments (INVENTORY_ROLES-only), esto es autoservicio: un
 * trabajador consulta lo que hay cargado en SU vehiculo.
 */
export async function listVehicleToolAssignments(user: AuthUser, vehicleId: string, filters: ListToolAssignmentsQuery) {
  const vehicle = await getVehicleOrThrow(vehicleId);
  const isHolder = vehicle.assignedToId === user.id;
  if (!isHolder && !INVENTORY_ROLES.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.VEHICLE_NOT_ASSIGNED_TO_YOU, "Este vehículo no está a tu cargo");
  }
  const assignments = await listToolAssignments({ ...filters, vehicleId, active: filters.active ?? true });
  // El tecnico ve en su Ban solo lo que ya acepto (lo pendiente sale en "Por aceptar").
  return isHolder ? assignments.filter((assignment) => !assignment.pendingAcceptance) : assignments;
}

/** Una herramienta que vuelve al Deposito suma su unidad y queda en la
 * carpeta Depósito (antes se quedaba en la carpeta donde estaba, ej.
 * "Herramientas asignadas", y no aparecia en el Deposito). */
export async function backToDeposit(db: Pick<typeof prisma, "inventoryItem" | "inventoryFolder">, itemId: string) {
  await db.inventoryItem.update({ where: { id: itemId }, data: { stockQuantity: { increment: 1 } } });
  const deposit = await db.inventoryFolder.findFirst({ where: { isDeposit: true }, select: { id: true } });
  if (deposit) {
    await db.inventoryItem.updateMany({
      where: { id: itemId, OR: [{ folderId: null }, { folderId: { not: deposit.id } }] },
      data: { folderId: deposit.id },
    });
  }
}

export async function createToolAssignment(input: CreateToolAssignmentInput) {
  const item = await prisma.inventoryItem.findUnique({ where: { id: input.itemId } });
  if (!item) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }
  if (item.type !== InventoryItemType.HERRAMIENTA) {
    throw ApiError.badRequest(ErrorCode.ITEM_NOT_A_TOOL, "Solo se pueden asignar ítems de tipo herramienta");
  }

  if (input.userId) {
    const user = await prisma.user.findUnique({ where: { id: input.userId } });
    if (!user) {
      throw ApiError.badRequest(ErrorCode.USER_NOT_FOUND, "El usuario a asignar no existe");
    }
    if (!INVENTORY_HOLDER_ROLES.includes(user.role) || !user.isActive) {
      throw ApiError.badRequest(ErrorCode.USER_NOT_FIELD_WORKER, `El usuario ${user.name} no puede tener herramientas a su cargo`);
    }
  } else {
    await getVehicleOrThrow(input.vehicleId!);
  }

  // La herramienta del catalogo es un tipo (ej. "Rotomartillo") con cantidad
  // en el Deposito: entregar una saca una unidad, y el item sigue en el
  // catalogo aunque quede en 0 (para sumarle unidades cuando se compren).
  // UPDATE condicional atomico: dos entregas a la vez no la dejan en negativo.
  const taken = await prisma.inventoryItem.updateMany({
    where: { id: input.itemId, stockQuantity: { gte: 1 } },
    data: { stockQuantity: { decrement: 1 } },
  });
  if (taken.count === 0) {
    throw ApiError.conflict(
      ErrorCode.TOOL_OUT_OF_STOCK,
      "No quedan unidades de esta herramienta en el Depósito: súmale unidades cuando compres más",
    );
  }

  // Quien la recibe la tiene que aceptar: el tecnico, o el tecnico a cargo de
  // la Ban (una Ban sin tecnico asignado no tiene quien acepte: queda directa).
  const recipientId = input.userId
    ? input.userId
    : ((await prisma.vehicle.findUnique({ where: { id: input.vehicleId! }, select: { assignedToId: true } }))?.assignedToId ?? null);

  const created = await prisma.toolAssignment.create({
    data: {
      itemId: input.itemId,
      userId: input.userId,
      vehicleId: input.vehicleId,
      condition: input.condition,
      pendingAcceptance: recipientId !== null,
    },
    include: toolAssignmentInclude,
  });

  if (recipientId) {
    sendPushToUser(recipientId, {
      title: "Te enviaron una herramienta del Depósito: acéptala",
      body: item.name,
      url: "/my-vehicle/materials",
    }).catch(() => undefined);
  }
  return serializeAssignment(created);
}

/** Herramientas del Deposito que el tecnico (o su Ban) todavia no acepto. */
export async function listMyPendingToolAssignments(userId: string) {
  const assignments = await prisma.toolAssignment.findMany({
    where: {
      pendingAcceptance: true,
      returnedAt: null,
      OR: [{ userId }, { vehicle: { assignedToId: userId } }],
    },
    include: toolAssignmentInclude,
    orderBy: { assignedAt: "asc" },
  });
  return assignments.map(serializeAssignment);
}

/** Aceptar: queda a su cargo. Rechazar: se marca devuelta y vuelve a estar
 * libre en el Deposito. */
export async function resolveToolAssignment(user: AuthUser, assignmentId: string, approved: boolean) {
  const assignment = await getAssignmentOrThrow(assignmentId);
  const vehicle = assignment.vehicleId
    ? await prisma.vehicle.findUnique({ where: { id: assignment.vehicleId }, select: { assignedToId: true } })
    : null;
  const isRecipient = assignment.userId === user.id || vehicle?.assignedToId === user.id;
  if (!isRecipient) {
    throw ApiError.forbidden(ErrorCode.TOOL_NOT_ASSIGNED_TO_YOU, "Esta herramienta no te la enviaron a ti");
  }
  const claimed = await prisma.toolAssignment.updateMany({
    where: { id: assignmentId, pendingAcceptance: true, returnedAt: null },
    data: approved ? { pendingAcceptance: false } : { pendingAcceptance: false, returnedAt: new Date() },
  });
  if (claimed.count === 0) {
    throw ApiError.forbidden(ErrorCode.TOOL_ASSIGNMENT_ALREADY_RETURNED, "Esta herramienta ya fue aceptada o rechazada");
  }
  if (!approved) {
    await backToDeposit(prisma, assignment.itemId);
  }
  const updated = await prisma.toolAssignment.findUniqueOrThrow({ where: { id: assignmentId }, include: toolAssignmentInclude });
  notifyInventoryRoles({
    title: approved ? "Herramienta aceptada" : "Herramienta rechazada (volvió al Depósito)",
    body: `${updated.user?.name ?? updated.vehicle?.plate ?? ""}: ${updated.item.name}`,
    url: "/inventory/technicians",
  }).catch(() => undefined);
  return serializeAssignment(updated);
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
  await backToDeposit(prisma, existing.itemId);
  return serializeAssignment(updated);
}

export async function requestToolTransfer(user: AuthUser, assignmentId: string, input: CreateToolTransferRequestInput) {
  const assignment = await getAssignmentOrThrow(assignmentId);
  if (assignment.returnedAt) {
    throw ApiError.forbidden(ErrorCode.TOOL_ASSIGNMENT_ALREADY_RETURNED, "Esta herramienta ya fue devuelta");
  }
  if (assignment.pendingAcceptance) {
    throw ApiError.forbidden(ErrorCode.TOOL_NOT_ASSIGNED_TO_YOU, "Primero hay que aceptar esta herramienta");
  }

  // Quien puede INICIAR la transferencia ("quien entrega") depende del
  // holder actual: si es una persona, solo ella (igual que siempre). Si es
  // un vehiculo, nadie "es" el vehiculo para decidir -- puede el trabajador
  // asignado a esa Ban, o gestion de inventario (mismo criterio que
  // fuel-requests: dueño o INVENTORY_ROLES).
  if (assignment.userId) {
    if (assignment.userId !== user.id) {
      throw ApiError.forbidden(ErrorCode.TOOL_NOT_ASSIGNED_TO_YOU, "Esta herramienta no está a tu cargo");
    }
  } else {
    const vehicle = await getVehicleOrThrow(assignment.vehicleId!);
    const isVehicleHolder = vehicle.assignedToId === user.id;
    if (!isVehicleHolder && !INVENTORY_ROLES.includes(user.role)) {
      throw ApiError.forbidden(ErrorCode.TOOL_NOT_ASSIGNED_TO_YOU, "Esta herramienta no está a tu cargo");
    }
  }

  if (input.toDeposit) {
    // Devolucion al Deposito: la acepta quien maneja inventario (ver resolve).
  } else if (input.toUserId) {
    if (assignment.userId === input.toUserId) {
      throw ApiError.badRequest(
        ErrorCode.TOOL_TRANSFER_TARGET_SAME_USER,
        "El destino de la transferencia no puede ser el mismo que el origen actual",
      );
    }
    const targetUser = await prisma.user.findUnique({ where: { id: input.toUserId } });
    if (!targetUser) {
      throw ApiError.badRequest(ErrorCode.USER_NOT_FOUND, "El usuario destino no existe");
    }
    if (!INVENTORY_HOLDER_ROLES.includes(targetUser.role) || !targetUser.isActive) {
      throw ApiError.badRequest(
        ErrorCode.USER_NOT_FIELD_WORKER,
        `El usuario ${targetUser.name} no es un Trabajador de Campo`,
      );
    }
  } else {
    if (assignment.vehicleId === input.toVehicleId) {
      throw ApiError.badRequest(
        ErrorCode.TOOL_TRANSFER_TARGET_SAME_USER,
        "El destino de la transferencia no puede ser el mismo que el origen actual",
      );
    }
    await getVehicleOrThrow(input.toVehicleId!);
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

  const created = await prisma.toolTransferRequest.create({
    data: {
      toolAssignmentId: assignmentId,
      fromUserId: assignment.userId,
      fromVehicleId: assignment.vehicleId,
      toUserId: input.toUserId,
      toVehicleId: input.toVehicleId,
    },
    include: toolTransferRequestInclude,
  });

  notifyTransferRecipient(created).catch((error) => {
    console.error(`No se pudo notificar la solicitud de transferencia ${created.id}:`, error);
  });

  return created;
}

/** Push best-effort a quien debe aprobar: la persona destino, o (si el
 * destino es un vehiculo) el trabajador asignado a esa Ban -- sin
 * destinatario personal claro (vehiculo sin asignar), no se notifica a
 * nadie puntual, la cola de INVENTORY_ROLES ya lo cubre desde la pantalla de
 * gestion. */
async function notifyTransferRecipient(
  request: Awaited<ReturnType<typeof prisma.toolTransferRequest.create>> & {
    toUser: { id: string; name: string } | null;
    toVehicle: { id: string; plate: string; brand: string; model: string } | null;
    toolAssignment: { item: { name: string } };
  },
): Promise<void> {
  if (!request.toUserId && !request.toVehicleId) {
    // Devolucion al Deposito: avisa a quien maneja inventario.
    await notifyInventoryRoles({
      title: "Devolución de herramienta al depósito",
      body: request.toolAssignment.item.name,
      url: "/inventory?folder=deposit",
    });
    return;
  }
  let recipientId: string | null = null;
  if (request.toUserId) {
    recipientId = request.toUserId;
  } else if (request.toVehicle) {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: request.toVehicle.id }, select: { assignedToId: true } });
    recipientId = vehicle?.assignedToId ?? null;
  }
  if (!recipientId) {
    return;
  }
  await sendPushToUser(recipientId, {
    title: "Transferencia de herramienta",
    body: request.toolAssignment.item.name,
    url: "/my-vehicle/materials",
  });
}

export async function listMyToolTransferRequests(userId: string) {
  return prisma.toolTransferRequest.findMany({
    where: { OR: [{ fromUserId: userId }, { toUserId: userId }] },
    include: toolTransferRequestInclude,
    orderBy: { requestedAt: "desc" },
  });
}

/** Cola de inventario: herramientas que un tecnico devuelve al Deposito
 * (sin persona ni vehiculo destino), pendientes de aceptar. */
export async function listDepositToolTransferRequests() {
  return prisma.toolTransferRequest.findMany({
    where: { toUserId: null, toVehicleId: null, status: ToolTransferStatus.PENDIENTE },
    include: toolTransferRequestInclude,
    orderBy: { requestedAt: "desc" },
  });
}

/** Transferencias donde el destino es UN vehiculo a cargo del trabajador
 * (para que pueda aprobarlas/rechazarlas desde "Mi vehiculo", igual que
 * listMyToolTransferRequests para las dirigidas a el como persona). */
export async function listVehicleToolTransferRequests(userId: string) {
  return prisma.toolTransferRequest.findMany({
    where: { toVehicle: { assignedToId: userId } },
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
  if (existing.status !== ToolTransferStatus.PENDIENTE) {
    throw ApiError.forbidden(ErrorCode.TOOL_TRANSFER_REQUEST_ALREADY_RESOLVED, "Esta solicitud ya fue resuelta");
  }

  // Quien aprueba/rechaza ("quien recibe decide"): la persona destino
  // misma, o -- si el destino es un vehiculo -- el trabajador asignado a esa
  // Ban (fallback INVENTORY_ROLES si no tiene nadie asignado). Ni siquiera
  // gestion puede pisar la decision de una persona destino real, mismo
  // criterio que antes.
  const isDepositReturn = !existing.toUserId && !existing.toVehicleId;
  if (isDepositReturn) {
    if (!INVENTORY_ROLES.includes(user.role)) {
      throw ApiError.forbidden(
        ErrorCode.TOOL_TRANSFER_NOT_YOURS_TO_RESOLVE,
        "Solo quien maneja el inventario puede recibir una devolución al Depósito",
      );
    }
  } else if (existing.toUserId) {
    if (existing.toUserId !== user.id) {
      throw ApiError.forbidden(
        ErrorCode.TOOL_TRANSFER_NOT_YOURS_TO_RESOLVE,
        "Solo quien recibe la herramienta puede aprobar o rechazar esta solicitud",
      );
    }
  } else {
    const targetVehicle = await getVehicleOrThrow(existing.toVehicleId!);
    const isVehicleHolder = targetVehicle.assignedToId === user.id;
    if (!isVehicleHolder && !INVENTORY_ROLES.includes(user.role)) {
      throw ApiError.forbidden(
        ErrorCode.TOOL_TRANSFER_NOT_YOURS_TO_RESOLVE,
        "Solo quien recibe la herramienta puede aprobar o rechazar esta solicitud",
      );
    }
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

    // Devuelta al Deposito: queda libre, sin nueva asignacion.
    if (isDepositReturn) {
      await backToDeposit(tx, assignment.itemId);
      return tx.toolTransferRequest.update({
        where: { id: requestId },
        data: { status: ToolTransferStatus.APROBADA, resolvedAt: new Date(), resolutionNote: input.note },
        include: toolTransferRequestInclude,
      });
    }

    await tx.toolAssignment.create({
      data: {
        itemId: assignment.itemId,
        userId: existing.toUserId,
        vehicleId: existing.toVehicleId,
        condition: assignment.condition,
      },
    });

    return tx.toolTransferRequest.update({
      where: { id: requestId },
      data: { status: ToolTransferStatus.APROBADA, resolvedAt: new Date(), resolutionNote: input.note },
      include: toolTransferRequestInclude,
    });
  });
}
