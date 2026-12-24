import { randomUUID } from "crypto";
import { InventoryItemType, MaterialTransferStatus, MaterialUsageSource, Prisma, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { hasInventoryAccess } from "../../middleware/auth.middleware";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { arubaDayRangeUtc } from "../../utils/geo";
import { sendPushToUser } from "../../utils/push";
import { canAccessProject } from "../projects/projects.service";
import type {
  CreateDeliveryInput,
  CreateUsageInput,
  ListDeliveriesQuery,
  ListUsagesQuery,
  UpdateUsageInput,
  AdjustTechnicianMaterialInput,
} from "./stock.validators";
import { INVENTORY_HOLDER_ROLES } from "./holders";

type AuthUser = { id: string; role: Role };

// Quienes pueden recibir material del Deposito / marcar material usado.
const MATERIAL_HOLDER_ROLES: Role[] = INVENTORY_HOLDER_ROLES;

export const itemSummarySelect = {
  id: true,
  name: true,
  unit: true,
  type: true,
  photoUrl: true,
  price: true,
} as const;

const deliveryInclude = {
  item: { select: itemSummarySelect },
  toUser: { select: { id: true, name: true } },
  deliveredBy: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
} as const;

const usageInclude = {
  item: { select: itemSummarySelect },
  usedBy: { select: { id: true, name: true } },
  editedBy: { select: { id: true, name: true } },
  recordedBy: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
  activity: { select: { id: true, title: true } },
  vehicle: { select: { id: true, plate: true } },
} as const;

/** El precio es dato de gestion: nunca sale en respuestas a otros roles. */
function stripUsagePrice<T extends { unitPrice?: unknown; item?: { price?: unknown } }>(row: T, canSeePrice: boolean) {
  if (canSeePrice) {
    return row;
  }
  const { unitPrice: _unitPrice, ...rest } = row;
  const item = row.item ? (({ price: _price, ...itemRest }) => itemRest)(row.item as { price?: unknown }) : undefined;
  return { ...rest, ...(item ? { item } : {}) } as T;
}

// ---------------------------------------------------------------------------
// Entregas: Deposito -> tecnico
// ---------------------------------------------------------------------------

export async function createDelivery(user: AuthUser, input: CreateDeliveryInput) {
  // Sin tecnico: el material sale del Deposito directo a un proyecto (solo gasto).
  const recipient = input.toUserId ? await prisma.user.findUnique({ where: { id: input.toUserId } }) : null;
  if (input.toUserId && (!recipient || !recipient.isActive || !MATERIAL_HOLDER_ROLES.includes(recipient.role))) {
    throw ApiError.badRequest(ErrorCode.STOCK_RECIPIENT_INVALID, "La entrega debe ser a un técnico activo");
  }

  if (input.projectId) {
    const project = await prisma.project.findUnique({ where: { id: input.projectId }, select: { id: true } });
    if (!project) {
      throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
    }
  }

  // Un mismo material repetido en el envio se suma.
  const merged = new Map<string, number>();
  for (const line of input.items) {
    merged.set(line.itemId, (merged.get(line.itemId) ?? 0) + line.quantity);
  }
  const items = await prisma.inventoryItem.findMany({ where: { id: { in: [...merged.keys()] } } });
  if (items.length !== merged.size) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }
  if (items.some((item) => item.type !== InventoryItemType.MATERIAL)) {
    // Las herramientas se asignan (ToolAssignment), no se entregan por cantidad.
    throw ApiError.badRequest(ErrorCode.ITEM_NOT_A_MATERIAL, "Solo se entregan materiales; las herramientas se asignan");
  }

  const batchId = randomUUID();
  const deliveries = await prisma.$transaction(async (tx) => {
    const created = [];
    for (const item of items) {
      const quantity = merged.get(item.id)!;
      // UPDATE condicional atomico (ver material-requests.service.ts): evita
      // que dos entregas concurrentes dejen el Deposito en negativo.
      const decremented = await tx.inventoryItem.updateMany({
        where: { id: item.id, stockQuantity: { gte: quantity } },
        data: { stockQuantity: { decrement: quantity } },
      });
      if (decremented.count === 0) {
        const current = await tx.inventoryItem.findUnique({ where: { id: item.id }, select: { stockQuantity: true } });
        throw ApiError.badRequest(
          ErrorCode.INSUFFICIENT_STOCK,
          `No hay stock suficiente de ${item.name}: quedan ${current?.stockQuantity ?? 0}, se pidieron ${quantity}`,
        );
      }
      if (input.projectId && !recipient) {
        // Sin tecnico: sale del Deposito directo como gasto del proyecto.
        await tx.materialUsage.create({
          data: {
            projectId: input.projectId,
            itemId: item.id,
            quantity,
            unitPrice: item.price,
            usedById: user.id,
            source: MaterialUsageSource.DEPOSIT,
            note: input.note,
          },
        });
      }
      // A un tecnico: sale del Deposito ya (reservado) y entra a su Ban recien
      // cuando el lo acepta (ver resolveDeliveryBatch). El proyecto, si se
      // indico, es solo informativo: al proyecto se carga lo que el tecnico
      // marque como usado (lo que sobre queda en su Ban, no en el proyecto).
      if (recipient) {
        created.push(
          await tx.materialDelivery.create({
            data: {
              batchId,
              itemId: item.id,
              quantity,
              unitPrice: item.price,
              toUserId: recipient.id,
              deliveredById: user.id,
              projectId: input.projectId,
              note: input.note,
              status: MaterialTransferStatus.PENDIENTE,
            },
            include: deliveryInclude,
          }),
        );
      }
    }
    return created;
  });

  if (recipient) {
    const summary = deliveries.map((delivery) => `${delivery.quantity} ${delivery.item.name}`).join(", ");
    const title = "Te enviaron material del Depósito: acéptalo";
    sendPushToUser(recipient.id, { title, body: summary, url: "/my-vehicle/materials" }).catch((error) => {
      console.error(`No se pudo notificar la entrega a ${recipient.id}:`, error);
    });
  }

  return deliveries;
}

/** Al ENTREGAR una solicitud de material: lo entregado queda a nombre de quien
 * lo pidio (stock personal) y se registra como entrega. El descuento del
 * Deposito ya lo hizo quien llama. Las herramientas no se cargan por cantidad. */
export async function creditUserStockForDelivery(
  tx: Prisma.TransactionClient,
  input: { recipientId: string; deliveredById: string; itemId: string; quantity: number; note?: string | null; projectId?: string | null },
): Promise<void> {
  const item = await tx.inventoryItem.findUnique({ where: { id: input.itemId } });
  if (!item || item.type !== InventoryItemType.MATERIAL) {
    return;
  }
  // Igual que cualquier entrega a un tecnico: pendiente hasta que la acepta.
  await tx.materialDelivery.create({
    data: {
      batchId: randomUUID(),
      itemId: input.itemId,
      quantity: input.quantity,
      unitPrice: item.price,
      toUserId: input.recipientId,
      deliveredById: input.deliveredById,
      note: input.note ?? "Entrega de solicitud de materiales",
      // Solo informativo: el material queda en el inventario del tecnico.
      projectId: input.projectId ?? undefined,
      status: MaterialTransferStatus.PENDIENTE,
    },
  });
}

/** Corrige la cantidad de un material a nombre de un tecnico (ej. ya no lo tiene
 * o se olvido devolverlo). Con returnToDeposit, lo que baja vuelve al Deposito. */
export async function adjustTechnicianMaterial(userId: string, itemId: string, input: AdjustTechnicianMaterialInput) {
  return prisma.$transaction(async (tx) => {
    const stock = await tx.userMaterialStock.findUnique({ where: { userId_itemId: { userId, itemId } } });
    if (!stock) {
      throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Este material no está a nombre del técnico");
    }
    const removed = stock.quantity - input.quantity;
    if (input.returnToDeposit && removed > 0) {
      await tx.inventoryItem.update({ where: { id: itemId }, data: { stockQuantity: { increment: removed } } });
    }
    return tx.userMaterialStock.update({
      where: { id: stock.id },
      data: { quantity: input.quantity },
      include: { item: { select: itemSummarySelect } },
    });
  });
}

export async function listDeliveries(filters: ListDeliveriesQuery) {
  return prisma.materialDelivery.findMany({
    where: {
      // Las rechazadas volvieron al Deposito: no cuentan como entregadas.
      status: { not: MaterialTransferStatus.RECHAZADA },
      ...(filters.userId ? { toUserId: filters.userId } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(filters.from || filters.to
        ? {
            createdAt: {
              ...(filters.from ? { gte: arubaDayRangeUtc(filters.from).start } : {}),
              ...(filters.to ? { lt: arubaDayRangeUtc(filters.to).end } : {}),
            },
          }
        : {}),
    },
    include: deliveryInclude,
    orderBy: { createdAt: "desc" },
    take: 500,
  });
}

// ---------------------------------------------------------------------------
// Stock del propio trabajador (personal + Ban)
// ---------------------------------------------------------------------------

/** Solo Administrador/Gerente cargan evidencias o material por un tecnico. */
const HELPER_ROLES: Role[] = [Role.ADMINISTRADOR, Role.GERENTE];

export async function getMyStock(user: AuthUser, forUserId?: string) {
  if (forUserId && forUserId !== user.id && !HELPER_ROLES.includes(user.role)) {
    throw ApiError.forbidden();
  }
  const ownerId = forUserId ?? user.id;
  const [personal, vehicles] = await Promise.all([
    prisma.userMaterialStock.findMany({
      where: { userId: ownerId, quantity: { gt: 0 } },
      include: { item: { select: { ...itemSummarySelect, price: false } } },
      orderBy: { item: { name: "asc" } },
    }),
    prisma.vehicle.findMany({
      where: { assignedToId: ownerId },
      select: {
        id: true,
        plate: true,
        brand: true,
        model: true,
        materialStocks: {
          where: { quantity: { gt: 0 } },
          include: { item: { select: { ...itemSummarySelect, price: false } } },
        },
      },
      orderBy: { plate: "asc" },
    }),
  ]);
  return {
    personal,
    vehicles: vehicles.map(({ materialStocks, ...vehicle }) => ({ ...vehicle, stock: materialStocks })),
  };
}

// ---------------------------------------------------------------------------
// Material usado en proyectos
// ---------------------------------------------------------------------------

/** Baja `quantity` del stock de origen con UPDATE condicional atomico. */
async function takeFromSource(
  tx: Prisma.TransactionClient,
  source: { source: MaterialUsageSource; userId: string; vehicleId: string | null; itemId: string },
  quantity: number,
): Promise<void> {
  if (source.source === MaterialUsageSource.DEPOSIT) {
    const result = await tx.inventoryItem.updateMany({
      where: { id: source.itemId, stockQuantity: { gte: quantity } },
      data: { stockQuantity: { decrement: quantity } },
    });
    if (result.count === 0) {
      throw ApiError.badRequest(ErrorCode.INSUFFICIENT_STOCK, "No hay stock suficiente en el Depósito");
    }
    return;
  }
  if (source.source === MaterialUsageSource.PERSONAL) {
    const result = await tx.userMaterialStock.updateMany({
      where: { userId: source.userId, itemId: source.itemId, quantity: { gte: quantity } },
      data: { quantity: { decrement: quantity } },
    });
    if (result.count === 0) {
      throw ApiError.badRequest(ErrorCode.USER_MATERIAL_INSUFFICIENT_STOCK, "No tienes suficiente de ese material a tu nombre");
    }
    return;
  }
  if (!source.vehicleId) {
    // La Ban ya no existe (se borro): no hay stock que mover.
    return;
  }
  const result = await tx.vehicleMaterialStock.updateMany({
    where: { vehicleId: source.vehicleId, itemId: source.itemId, quantity: { gte: quantity } },
    data: { quantity: { decrement: quantity } },
  });
  if (result.count === 0) {
    throw ApiError.badRequest(ErrorCode.VEHICLE_MATERIAL_INSUFFICIENT_STOCK, "No hay suficiente de ese material en la Ban");
  }
}

/** Devuelve `quantity` al stock de origen. */
async function giveBackToSource(
  tx: Prisma.TransactionClient,
  source: { source: MaterialUsageSource; userId: string; vehicleId: string | null; itemId: string },
  quantity: number,
): Promise<void> {
  if (source.source === MaterialUsageSource.DEPOSIT) {
    await tx.inventoryItem.update({ where: { id: source.itemId }, data: { stockQuantity: { increment: quantity } } });
    return;
  }
  if (source.source === MaterialUsageSource.PERSONAL) {
    await tx.userMaterialStock.upsert({
      where: { userId_itemId: { userId: source.userId, itemId: source.itemId } },
      update: { quantity: { increment: quantity } },
      create: { userId: source.userId, itemId: source.itemId, quantity },
    });
    return;
  }
  if (!source.vehicleId) {
    return;
  }
  await tx.vehicleMaterialStock.upsert({
    where: { vehicleId_itemId: { vehicleId: source.vehicleId, itemId: source.itemId } },
    update: { quantity: { increment: quantity } },
    create: { vehicleId: source.vehicleId, itemId: source.itemId, quantity },
  });
}

export async function createUsage(user: AuthUser, input: CreateUsageInput) {
  if (input.clientEventId) {
    const existing = await prisma.materialUsage.findUnique({
      where: { clientEventId: input.clientEventId },
      include: usageInclude,
    });
    if (existing && (existing.usedById === user.id || existing.recordedById === user.id)) {
      return existing;
    }
  }

  // Cargado por Administrador/Gerente a nombre de un tecnico de la actividad:
  // el material sale del stock de ese tecnico (personal o su Ban) y el
  // registro guarda quien lo cargo.
  const helping = Boolean(input.forUserId && input.forUserId !== user.id);
  if (helping) {
    if (!HELPER_ROLES.includes(user.role)) {
      throw ApiError.forbidden();
    }
    if (!input.activityId) {
      throw ApiError.badRequest(ErrorCode.VALIDATION_ERROR, "Indica la actividad");
    }
    const assigned = await prisma.activityAssignment.findUnique({
      where: { activityId_userId: { activityId: input.activityId, userId: input.forUserId! } },
      select: { id: true },
    });
    if (!assigned) {
      throw ApiError.badRequest(ErrorCode.VALIDATION_ERROR, "Ese técnico no está en la actividad");
    }
  }
  const owner: AuthUser = helping ? { ...user, id: input.forUserId!, role: Role.TRABAJADOR_CAMPO } : user;

  if (!(await canAccessProject(user, input.projectId))) {
    throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
  }
  if (input.activityId) {
    const activity = await prisma.activity.findFirst({
      where: { id: input.activityId, projectId: input.projectId },
      select: { id: true },
    });
    if (!activity) {
      throw ApiError.notFound(ErrorCode.ACTIVITY_NOT_FOUND, "Actividad no encontrada en ese proyecto");
    }
  }
  const item = await prisma.inventoryItem.findUnique({ where: { id: input.itemId } });
  if (!item) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }
  if (item.type !== InventoryItemType.MATERIAL) {
    throw ApiError.badRequest(ErrorCode.ITEM_NOT_A_MATERIAL, "Solo se registran materiales como usados");
  }

  let vehicleId: string | null = null;
  if (input.source === MaterialUsageSource.VEHICLE) {
    const vehicle = await prisma.vehicle.findUnique({ where: { id: input.vehicleId! } });
    if (!vehicle) {
      throw ApiError.notFound(ErrorCode.VEHICLE_NOT_FOUND, "Vehículo no encontrado");
    }
    if (vehicle.assignedToId !== owner.id) {
      throw ApiError.forbidden(ErrorCode.MATERIAL_USAGE_VEHICLE_NOT_YOURS, "Esa Ban no está a tu cargo");
    }
    vehicleId = vehicle.id;
  }

  return prisma.$transaction(async (tx) => {
    await takeFromSource(tx, { source: input.source, userId: owner.id, vehicleId, itemId: item.id }, input.quantity);
    return tx.materialUsage.create({
      data: {
        projectId: input.projectId,
        activityId: input.activityId,
        itemId: item.id,
        quantity: input.quantity,
        unitPrice: item.price,
        usedById: owner.id,
        recordedById: helping ? user.id : null,
        source: input.source,
        vehicleId,
        note: input.note,
        clientEventId: input.clientEventId,
      },
      include: usageInclude,
    });
  });
}

export async function listUsages(user: AuthUser, filters: ListUsagesQuery) {
  const canSeePrice = hasInventoryAccess(user);
  const usages = await prisma.materialUsage.findMany({
    where: {
      // Un trabajador solo ve lo que el mismo marco; la gestion de inventario, todo.
      ...(canSeePrice ? {} : { usedById: user.id }),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(filters.activityId ? { activityId: filters.activityId } : {}),
      ...(filters.userId && canSeePrice ? { usedById: filters.userId } : {}),
    },
    include: usageInclude,
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return usages.map((usage) => stripUsagePrice(usage, canSeePrice));
}

async function getUsageOrThrow(usageId: string) {
  const usage = await prisma.materialUsage.findUnique({ where: { id: usageId } });
  if (!usage) {
    throw ApiError.notFound(ErrorCode.MATERIAL_USAGE_NOT_FOUND, "Registro de material usado no encontrado");
  }
  return usage;
}

/** Corrige la cantidad (o la nota) de un registro. La diferencia se ajusta en
 * el stock de origen: si sube, sale mas; si baja, vuelve lo que sobro. */
export async function updateUsage(editor: AuthUser, usageId: string, input: UpdateUsageInput) {
  const usage = await getUsageOrThrow(usageId);
  const delta = input.quantity !== undefined ? input.quantity - usage.quantity : 0;
  const source = { source: usage.source, userId: usage.usedById, vehicleId: usage.vehicleId, itemId: usage.itemId };

  return prisma.$transaction(async (tx) => {
    if (delta > 0) {
      await takeFromSource(tx, source, delta);
    } else if (delta < 0) {
      await giveBackToSource(tx, source, -delta);
    }
    return tx.materialUsage.update({
      where: { id: usageId },
      data: {
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        editedById: editor.id,
        editedAt: new Date(),
      },
      include: usageInclude,
    });
  });
}

/** Borra el registro y devuelve todo al stock de origen. */
export async function deleteUsage(usageId: string) {
  const usage = await getUsageOrThrow(usageId);
  await prisma.$transaction(async (tx) => {
    await giveBackToSource(
      tx,
      { source: usage.source, userId: usage.usedById, vehicleId: usage.vehicleId, itemId: usage.itemId },
      usage.quantity,
    );
    await tx.materialUsage.delete({ where: { id: usageId } });
  });
}

// ---------------------------------------------------------------------------
// El tecnico acepta (o rechaza) lo que le envio el Deposito
// ---------------------------------------------------------------------------

/** Entregas del Deposito que el tecnico todavia no acepto. */
export async function listMyPendingDeliveries(userId: string) {
  return prisma.materialDelivery.findMany({
    where: { toUserId: userId, status: MaterialTransferStatus.PENDIENTE },
    include: deliveryInclude,
    orderBy: { createdAt: "asc" },
  });
}

/** Acepta o rechaza un envio completo del Deposito (todas sus lineas). Al
 * aceptar entra a su Ban; al rechazar vuelve al Deposito. */
/** Envios del Deposito que el tecnico todavia no acepto ("en camino"): ya se
 * descontaron del Deposito pero aun no estan en su Ban. Se muestran en
 * Inventario para que no parezca que el material desaparecio. */
export async function listPendingDeliveries() {
  return prisma.materialDelivery.findMany({
    where: { status: MaterialTransferStatus.PENDIENTE },
    include: deliveryInclude,
    orderBy: { createdAt: "asc" },
  });
}

/** Devuelve al Deposito los envios pendientes que cumplan `where` (los marca
 * RECHAZADA). Solo los que siguen PENDIENTE: dos toques no suman dos veces. */
export async function returnPendingDeliveriesToDeposit(
  tx: Prisma.TransactionClient,
  where: Prisma.MaterialDeliveryWhereInput,
): Promise<number> {
  const lines = await tx.materialDelivery.findMany({ where: { ...where, status: MaterialTransferStatus.PENDIENTE } });
  let returned = 0;
  for (const line of lines) {
    const claimed = await tx.materialDelivery.updateMany({
      where: { id: line.id, status: MaterialTransferStatus.PENDIENTE },
      data: { status: MaterialTransferStatus.RECHAZADA, resolvedAt: new Date() },
    });
    if (claimed.count === 1) {
      await tx.inventoryItem.update({ where: { id: line.itemId }, data: { stockQuantity: { increment: line.quantity } } });
      returned += 1;
    }
  }
  return returned;
}

/** Quien maneja inventario cancela un envio que el tecnico no ha aceptado:
 * el material vuelve al Deposito. */
export async function cancelDeliveryBatch(batchId: string) {
  const lines = await prisma.materialDelivery.findMany({
    where: { batchId },
    include: deliveryInclude,
  });
  if (lines.length === 0) {
    throw ApiError.notFound(ErrorCode.MATERIAL_TRANSFER_NOT_FOUND, "Envío no encontrado");
  }
  const returned = await prisma.$transaction((tx) => returnPendingDeliveriesToDeposit(tx, { batchId }));
  if (returned === 0) {
    throw ApiError.forbidden(ErrorCode.MATERIAL_TRANSFER_ALREADY_RESOLVED, "Este envío ya fue resuelto");
  }
  const recipient = lines[0].toUser;
  if (recipient) {
    const summary = lines.map((line) => `${line.quantity} ${line.item.name}`).join(", ");
    sendPushToUser(recipient.id, { title: "Se canceló un envío del Depósito", body: summary, url: "/my-vehicle/materials" }).catch(
      () => undefined,
    );
  }
  return prisma.materialDelivery.findMany({ where: { batchId }, include: deliveryInclude });
}

export async function resolveDeliveryBatch(user: AuthUser, batchId: string, approved: boolean) {
  const lines = await prisma.materialDelivery.findMany({
    where: { batchId, toUserId: user.id, status: MaterialTransferStatus.PENDIENTE },
  });
  if (lines.length === 0) {
    throw ApiError.notFound(ErrorCode.MATERIAL_TRANSFER_NOT_FOUND, "No hay un envío pendiente tuyo con ese número");
  }
  const resolved = await prisma.$transaction(async (tx) => {
    // Solo las que siguen pendientes (dos toques seguidos no duplican nada).
    const claimed = await tx.materialDelivery.updateMany({
      where: { id: { in: lines.map((line) => line.id) }, status: MaterialTransferStatus.PENDIENTE },
      data: { status: approved ? MaterialTransferStatus.APROBADA : MaterialTransferStatus.RECHAZADA, resolvedAt: new Date() },
    });
    if (claimed.count !== lines.length) {
      throw ApiError.forbidden(ErrorCode.MATERIAL_TRANSFER_ALREADY_RESOLVED, "Este envío ya fue resuelto");
    }
    for (const line of lines) {
      if (approved) {
        await tx.userMaterialStock.upsert({
          where: { userId_itemId: { userId: user.id, itemId: line.itemId } },
          update: { quantity: { increment: line.quantity } },
          create: { userId: user.id, itemId: line.itemId, quantity: line.quantity },
        });
      } else {
        await tx.inventoryItem.update({ where: { id: line.itemId }, data: { stockQuantity: { increment: line.quantity } } });
      }
    }
    return tx.materialDelivery.findMany({ where: { batchId }, include: deliveryInclude });
  });

  const summary = resolved.map((line) => `${line.quantity} ${line.item.name}`).join(", ");
  const sender = resolved[0]?.deliveredById;
  if (sender) {
    sendPushToUser(sender, {
      title: approved ? `${resolved[0].toUser.name} aceptó el envío` : `${resolved[0].toUser.name} rechazó el envío`,
      body: approved ? summary : `${summary} (volvió al Depósito)`,
      url: "/inventory",
    }).catch(() => undefined);
  }
  return resolved;
}
