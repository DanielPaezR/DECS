import { InventoryItemType, MaterialTransferStatus, Prisma, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { INVENTORY_ROLES } from "../../middleware/auth.middleware";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { sendPushToUser } from "../../utils/push";
import type {
  AddStockInput,
  CreateTransferInput,
  ListTransfersQuery,
  ResolveTransferInput,
} from "./vehicle-materials.validators";

type AuthUser = { id: string; role: Role };

// Quienes pueden VER lo que hay en una Ban ajena (solo lectura): gestion de
// flota (mismo criterio que MANAGERS en vehicles.routes.ts) y de inventario.
const STOCK_VIEW_ROLES: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR, Role.MERCADERISTA];

const itemSummarySelect = { id: true, name: true, unit: true, type: true, photoUrl: true } as const;
const vehicleSummarySelect = {
  id: true,
  plate: true,
  brand: true,
  model: true,
  assignedTo: { select: { id: true, name: true } },
} as const;

const transferInclude = {
  item: { select: itemSummarySelect },
  fromVehicle: { select: vehicleSummarySelect },
  toVehicle: { select: vehicleSummarySelect },
  requestedBy: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const;

async function getVehicleOrThrow(vehicleId: string) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!vehicle) {
    throw ApiError.notFound(ErrorCode.VEHICLE_NOT_FOUND, "Vehículo no encontrado");
  }
  return vehicle;
}

async function getMaterialOrThrow(itemId: string) {
  const item = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
  if (!item) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }
  if (item.type !== InventoryItemType.MATERIAL) {
    throw ApiError.badRequest(ErrorCode.ITEM_NOT_A_MATERIAL, "Este ítem no es un material");
  }
  return item;
}

/** Dueño de la Ban (trabajador asignado) o gestion de inventario. */
function assertCanActOnVehicle(user: AuthUser, vehicle: { assignedToId: string | null }) {
  if (vehicle.assignedToId !== user.id && !INVENTORY_ROLES.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.VEHICLE_NOT_ASSIGNED_TO_YOU, "Este vehículo no está a tu cargo");
  }
}

export async function listVehicleStock(user: AuthUser, vehicleId: string) {
  const vehicle = await getVehicleOrThrow(vehicleId);
  if (vehicle.assignedToId !== user.id && !STOCK_VIEW_ROLES.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.VEHICLE_NOT_ASSIGNED_TO_YOU, "Este vehículo no está a tu cargo");
  }
  return prisma.vehicleMaterialStock.findMany({
    where: { vehicleId, quantity: { gt: 0 } },
    include: { item: { select: itemSummarySelect } },
    orderBy: { item: { name: "asc" } },
  });
}

/** Registrar material que ya tiene fisicamente la Ban. No toca el stock del
 * deposito central (ese solo baja cuando se ENTREGA una solicitud, ver
 * creditVehicleStockForDelivery) -- esto es un conteo de "lo que hay aca". */
export async function addVehicleStock(user: AuthUser, input: AddStockInput) {
  const vehicle = await getVehicleOrThrow(input.vehicleId);
  assertCanActOnVehicle(user, vehicle);
  await getMaterialOrThrow(input.itemId);

  return prisma.vehicleMaterialStock.upsert({
    where: { vehicleId_itemId: { vehicleId: input.vehicleId, itemId: input.itemId } },
    update: { quantity: { increment: input.quantity } },
    create: { vehicleId: input.vehicleId, itemId: input.itemId, quantity: input.quantity },
    include: { item: { select: itemSummarySelect } },
  });
}

/** Al ENTREGAR una solicitud de material, lo entregado queda cargado en la
 * Ban de quien lo pidio (la primera que tenga asignada, por placa). Sin Ban
 * asignada no hace nada: la solicitud sigue siendo un registro valido. */
export async function creditVehicleStockForDelivery(
  tx: Prisma.TransactionClient,
  requesterId: string,
  itemId: string,
  quantity: number,
): Promise<void> {
  const item = await tx.inventoryItem.findUnique({ where: { id: itemId }, select: { type: true } });
  if (item?.type !== InventoryItemType.MATERIAL) {
    return;
  }
  const vehicle = await tx.vehicle.findFirst({ where: { assignedToId: requesterId }, orderBy: { plate: "asc" } });
  if (!vehicle) {
    return;
  }
  await tx.vehicleMaterialStock.upsert({
    where: { vehicleId_itemId: { vehicleId: vehicle.id, itemId } },
    update: { quantity: { increment: quantity } },
    create: { vehicleId: vehicle.id, itemId, quantity },
  });
}

export async function requestTransfer(user: AuthUser, input: CreateTransferInput) {
  const fromVehicle = await getVehicleOrThrow(input.fromVehicleId);
  assertCanActOnVehicle(user, fromVehicle);
  const toVehicleId = input.toVehicleId ?? null;
  if (toVehicleId === input.fromVehicleId) {
    throw ApiError.badRequest(
      ErrorCode.MATERIAL_TRANSFER_SAME_VEHICLE,
      "El destino no puede ser la misma Ban de origen",
    );
  }
  if (toVehicleId) {
    await getVehicleOrThrow(toVehicleId);
  }
  await getMaterialOrThrow(input.itemId);

  const stock = await prisma.vehicleMaterialStock.findUnique({
    where: { vehicleId_itemId: { vehicleId: input.fromVehicleId, itemId: input.itemId } },
  });
  if (!stock || stock.quantity < input.quantity) {
    throw ApiError.badRequest(
      ErrorCode.VEHICLE_MATERIAL_INSUFFICIENT_STOCK,
      `No tienes suficiente de este material en la Ban: hay ${stock?.quantity ?? 0}, quieres enviar ${input.quantity}`,
    );
  }

  const created = await prisma.materialTransfer.create({
    data: {
      itemId: input.itemId,
      quantity: input.quantity,
      fromVehicleId: input.fromVehicleId,
      toVehicleId,
      requestedById: user.id,
      note: input.note,
    },
    include: transferInclude,
  });

  notifyTransferRecipients(created).catch((error) => {
    console.error(`No se pudo notificar el envío de materiales ${created.id}:`, error);
  });

  return created;
}

/** Push best-effort a quien debe aceptar: el tecnico de la Ban destino, o --
 * si el destino es el deposito -- los Mercaderistas activos. */
async function notifyTransferRecipients(transfer: {
  quantity: number;
  item: { name: string };
  toVehicle: { assignedTo: { id: string } | null } | null;
}): Promise<void> {
  const body = `${transfer.quantity} × ${transfer.item.name}`;
  if (transfer.toVehicle) {
    const recipientId = transfer.toVehicle.assignedTo?.id;
    if (recipientId) {
      await sendPushToUser(recipientId, { title: "Te quieren enviar materiales", body, url: "/my-vehicle/send" });
    }
    return;
  }
  const inventoryUsers = await prisma.user.findMany({
    where: { role: Role.MERCADERISTA, isActive: true },
    select: { id: true },
  });
  await Promise.all(
    inventoryUsers.map((u) =>
      sendPushToUser(u.id, { title: "Devolución de materiales al depósito", body, url: "/material-requests" }),
    ),
  );
}

/** Envios donde soy quien envia o quien recibe (via mis Bans), con historial. */
export async function listMyTransfers(userId: string) {
  return prisma.materialTransfer.findMany({
    where: { OR: [{ fromVehicle: { assignedToId: userId } }, { toVehicle: { assignedToId: userId } }] },
    include: transferInclude,
    orderBy: { requestedAt: "desc" },
  });
}

/** Cola de gestion de inventario (incluye devoluciones al deposito). */
export async function listAllTransfers(filters: ListTransfersQuery) {
  return prisma.materialTransfer.findMany({
    where: filters.status ? { status: filters.status } : {},
    include: transferInclude,
    orderBy: { requestedAt: "desc" },
  });
}

/** Bans de otros tecnicos a las que puedo enviar materiales. */
export async function listDestinations(userId: string) {
  return prisma.vehicle.findMany({
    where: {
      assignedToId: { not: null, notIn: [userId] },
      assignedTo: { is: { isActive: true, role: Role.TRABAJADOR_CAMPO } },
    },
    select: vehicleSummarySelect,
    orderBy: { plate: "asc" },
  });
}

export async function resolveTransfer(user: AuthUser, transferId: string, input: ResolveTransferInput) {
  const existing = await prisma.materialTransfer.findUnique({
    where: { id: transferId },
    include: { toVehicle: { select: { assignedToId: true } } },
  });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.MATERIAL_TRANSFER_NOT_FOUND, "Envío de materiales no encontrado");
  }
  if (existing.status !== MaterialTransferStatus.PENDIENTE) {
    throw ApiError.forbidden(ErrorCode.MATERIAL_TRANSFER_ALREADY_RESOLVED, "Este envío ya fue resuelto");
  }

  // "Quien recibe decide": el tecnico de la Ban destino. Gestion de
  // inventario solo si esa Ban no tiene a nadie asignado, o si el destino es
  // el deposito (nadie mas puede aceptar la devolucion).
  const destinationHolderId = existing.toVehicle?.assignedToId ?? null;
  const canResolve = destinationHolderId ? destinationHolderId === user.id : INVENTORY_ROLES.includes(user.role);
  if (!canResolve) {
    throw ApiError.forbidden(
      ErrorCode.MATERIAL_TRANSFER_NOT_YOURS_TO_RESOLVE,
      "Solo quien recibe los materiales puede aceptar o rechazar este envío",
    );
  }

  const resolution = { resolvedById: user.id, resolvedAt: new Date(), resolutionNote: input.note };

  if (!input.approved) {
    const rejected = await prisma.materialTransfer.update({
      where: { id: transferId },
      data: { status: MaterialTransferStatus.RECHAZADA, ...resolution },
      include: transferInclude,
    });
    notifyRequester(rejected, "rechazó").catch(() => undefined);
    return rejected;
  }

  // Descuento condicional (WHERE quantity >= n + decrement en el mismo UPDATE),
  // mismo criterio que resolveMaterialRequest: dos aceptaciones concurrentes no
  // pueden dejar la Ban en negativo.
  const approved = await prisma.$transaction(async (tx) => {
    const decremented = await tx.vehicleMaterialStock.updateMany({
      where: { vehicleId: existing.fromVehicleId, itemId: existing.itemId, quantity: { gte: existing.quantity } },
      data: { quantity: { decrement: existing.quantity } },
    });
    if (decremented.count === 0) {
      throw ApiError.badRequest(
        ErrorCode.VEHICLE_MATERIAL_INSUFFICIENT_STOCK,
        "La Ban de origen ya no tiene suficiente de este material para completar el envío",
      );
    }

    if (existing.toVehicleId) {
      await tx.vehicleMaterialStock.upsert({
        where: { vehicleId_itemId: { vehicleId: existing.toVehicleId, itemId: existing.itemId } },
        update: { quantity: { increment: existing.quantity } },
        create: { vehicleId: existing.toVehicleId, itemId: existing.itemId, quantity: existing.quantity },
      });
    } else {
      await tx.inventoryItem.update({
        where: { id: existing.itemId },
        data: { stockQuantity: { increment: existing.quantity } },
      });
    }

    return tx.materialTransfer.update({
      where: { id: transferId },
      data: { status: MaterialTransferStatus.APROBADA, ...resolution },
      include: transferInclude,
    });
  });
  notifyRequester(approved, "aceptó").catch(() => undefined);
  return approved;
}

async function notifyRequester(
  transfer: { requestedById: string; quantity: number; item: { name: string } },
  verb: string,
): Promise<void> {
  await sendPushToUser(transfer.requestedById, {
    title: `Envío de materiales: ${verb}`,
    body: `${transfer.quantity} × ${transfer.item.name}`,
    url: "/my-vehicle/send",
  });
}
