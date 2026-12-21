import { InventoryItemType, MaterialTransferStatus, Prisma, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { INVENTORY_ROLES } from "../../middleware/auth.middleware";
import { notifyInventoryRoles, sendPushToUser } from "../../utils/push";
import { itemSummarySelect } from "./stock.service";
import type { CreateUserMaterialTransferInput, ResolveUserMaterialTransferInput } from "./stock.validators";
import { INVENTORY_HOLDER_ROLES } from "./holders";

type AuthUser = { id: string; role: Role };

// Quienes tienen material a su nombre (mismo criterio que las entregas).
const MATERIAL_HOLDER_ROLES: Role[] = INVENTORY_HOLDER_ROLES;

const transferInclude = {
  item: { select: { ...itemSummarySelect, price: false } },
  fromUser: { select: { id: true, name: true } },
  toUser: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const;

// El inventario del tecnico es uno solo ("su Ban"): lo que tiene a su nombre
// (lo que le entrega el Deposito) mas lo cargado en los vehiculos a su cargo.
type Db = Prisma.TransactionClient | typeof prisma;

async function availableForTechnician(db: Db, userId: string, itemId: string): Promise<number> {
  const [personal, vans] = await Promise.all([
    db.userMaterialStock.findUnique({ where: { userId_itemId: { userId, itemId } } }),
    db.vehicleMaterialStock.findMany({ where: { itemId, vehicle: { assignedToId: userId } } }),
  ]);
  return (personal?.quantity ?? 0) + vans.reduce((sum, row) => sum + row.quantity, 0);
}

/** Descuenta primero de lo que tiene a su nombre y el resto de sus Bans (con
 * UPDATE condicional, sin negativos). false si no alcanza: la transaccion se
 * revierte entera. */
async function takeFromTechnician(tx: Prisma.TransactionClient, userId: string, itemId: string, quantity: number) {
  let remaining = quantity;
  const personal = await tx.userMaterialStock.findUnique({ where: { userId_itemId: { userId, itemId } } });
  const fromPersonal = Math.min(remaining, personal?.quantity ?? 0);
  if (fromPersonal > 0) {
    const updated = await tx.userMaterialStock.updateMany({
      where: { userId, itemId, quantity: { gte: fromPersonal } },
      data: { quantity: { decrement: fromPersonal } },
    });
    if (updated.count === 0) {
      return false;
    }
    remaining -= fromPersonal;
  }
  if (remaining > 0) {
    const vans = await tx.vehicleMaterialStock.findMany({
      where: { itemId, quantity: { gt: 0 }, vehicle: { assignedToId: userId } },
      orderBy: { quantity: "desc" },
    });
    for (const van of vans) {
      if (remaining === 0) {
        break;
      }
      const take = Math.min(remaining, van.quantity);
      const updated = await tx.vehicleMaterialStock.updateMany({
        where: { id: van.id, quantity: { gte: take } },
        data: { quantity: { decrement: take } },
      });
      if (updated.count === 0) {
        return false;
      }
      remaining -= take;
    }
  }
  return remaining === 0;
}

// ---------------------------------------------------------------------------
// Pase de material entre tecnicos (de lo que tiene a su nombre). Igual que el
// envio entre Bans: nada se mueve hasta que quien recibe lo acepta, y el
// descuento se hace al aceptar (con UPDATE condicional, sin negativos).
// ---------------------------------------------------------------------------

export async function requestUserMaterialTransfer(user: AuthUser, input: CreateUserMaterialTransferInput) {
  let recipient: { id: string } | null = null;
  if (!input.toDeposit) {
    if (input.toUserId === user.id) {
      throw ApiError.badRequest(ErrorCode.STOCK_RECIPIENT_INVALID, "No puedes pasarte material a ti mismo");
    }
    const found = await prisma.user.findUnique({ where: { id: input.toUserId! } });
    if (!found || !found.isActive || !MATERIAL_HOLDER_ROLES.includes(found.role)) {
      throw ApiError.badRequest(ErrorCode.STOCK_RECIPIENT_INVALID, "El material solo se puede pasar a un técnico activo");
    }
    recipient = found;
  }
  const item = await prisma.inventoryItem.findUnique({ where: { id: input.itemId } });
  if (!item) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }
  if (item.type !== InventoryItemType.MATERIAL) {
    throw ApiError.badRequest(ErrorCode.ITEM_NOT_A_MATERIAL, "Solo se pasan materiales; las herramientas se transfieren aparte");
  }

  const available = await availableForTechnician(prisma, user.id, input.itemId);
  if (available < input.quantity) {
    throw ApiError.badRequest(
      ErrorCode.USER_MATERIAL_INSUFFICIENT_STOCK,
      `No tienes suficiente de este material: tienes ${available}, quieres pasar ${input.quantity}`,
    );
  }

  const created = await prisma.userMaterialTransfer.create({
    data: {
      itemId: input.itemId,
      quantity: input.quantity,
      fromUserId: user.id,
      toUserId: recipient?.id ?? null,
      note: input.note,
    },
    include: transferInclude,
  });

  const body = `${created.fromUser.name}: ${created.quantity} ${created.item.name}`;
  const notify = recipient
    ? sendPushToUser(recipient.id, { title: "Te quieren pasar material", body, url: "/my-vehicle/materials" })
    : notifyInventoryRoles({ title: "Devolución de material al depósito", body, url: "/inventory?folder=deposit" });
  notify.catch((error) => {
    console.error(`No se pudo notificar el pase de material ${created.id}:`, error);
  });

  return created;
}

/** Pases donde soy quien pasa o quien recibe, con historial. */
export async function listMyUserMaterialTransfers(userId: string) {
  return prisma.userMaterialTransfer.findMany({
    where: { OR: [{ fromUserId: userId }, { toUserId: userId }] },
    include: transferInclude,
    orderBy: { requestedAt: "desc" },
    take: 50,
  });
}

/** Devoluciones de material de los tecnicos al Deposito que faltan aceptar. */
export async function listPendingDepositMaterialReturns() {
  return prisma.userMaterialTransfer.findMany({
    where: { toUserId: null, status: MaterialTransferStatus.PENDIENTE },
    include: transferInclude,
    orderBy: { requestedAt: "asc" },
  });
}

export async function resolveUserMaterialTransfer(
  user: AuthUser,
  transferId: string,
  input: ResolveUserMaterialTransferInput,
) {
  const existing = await prisma.userMaterialTransfer.findUnique({ where: { id: transferId } });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.MATERIAL_TRANSFER_NOT_FOUND, "Pase de material no encontrado");
  }
  if (existing.status !== MaterialTransferStatus.PENDIENTE) {
    throw ApiError.forbidden(ErrorCode.MATERIAL_TRANSFER_ALREADY_RESOLVED, "Este pase ya fue resuelto");
  }
  // "Quien recibe decide": el tecnico destino, o -- si es una devolucion al
  // Deposito -- quien maneja inventario. Quien lo envio puede cancelarlo
  // (rechazarlo) mientras siga pendiente.
  const isDepositReturn = existing.toUserId === null;
  const isRecipient = isDepositReturn ? INVENTORY_ROLES.includes(user.role) : existing.toUserId === user.id;
  const isSenderCancelling = existing.fromUserId === user.id && !input.approved;
  if (!isRecipient && !isSenderCancelling) {
    throw ApiError.forbidden(
      ErrorCode.MATERIAL_TRANSFER_NOT_YOURS_TO_RESOLVE,
      "Solo quien recibe el material puede aceptar o rechazar este pase",
    );
  }

  const resolution = { resolvedById: user.id, resolvedAt: new Date(), resolutionNote: input.note };
  const receiverName = (transfer: { toUser: { name: string } | null }) => transfer.toUser?.name ?? "El Depósito";

  if (!input.approved) {
    const rejected = await prisma.userMaterialTransfer.update({
      where: { id: transferId },
      data: { status: MaterialTransferStatus.RECHAZADA, ...resolution },
      include: transferInclude,
    });
    if (isRecipient) {
      sendPushToUser(existing.fromUserId, {
        title: isDepositReturn ? "Devolución rechazada" : "Pase de material rechazado",
        body: `${receiverName(rejected)} rechazó ${rejected.quantity} ${rejected.item.name}`,
        url: "/my-vehicle/materials",
      }).catch(() => undefined);
    }
    return rejected;
  }

  const approved = await prisma.$transaction(async (tx) => {
    const taken = await takeFromTechnician(tx, existing.fromUserId, existing.itemId, existing.quantity);
    if (!taken) {
      throw ApiError.badRequest(
        ErrorCode.USER_MATERIAL_INSUFFICIENT_STOCK,
        "Quien te lo pasa ya no tiene suficiente de este material para completar el pase",
      );
    }
    if (existing.toUserId) {
      await tx.userMaterialStock.upsert({
        where: { userId_itemId: { userId: existing.toUserId, itemId: existing.itemId } },
        update: { quantity: { increment: existing.quantity } },
        create: { userId: existing.toUserId, itemId: existing.itemId, quantity: existing.quantity },
      });
    } else {
      await tx.inventoryItem.update({
        where: { id: existing.itemId },
        data: { stockQuantity: { increment: existing.quantity } },
      });
    }
    return tx.userMaterialTransfer.update({
      where: { id: transferId },
      data: { status: MaterialTransferStatus.APROBADA, ...resolution },
      include: transferInclude,
    });
  });

  sendPushToUser(existing.fromUserId, {
    title: isDepositReturn ? "Devolución aceptada" : "Pase de material aceptado",
    body: `${receiverName(approved)} aceptó ${approved.quantity} ${approved.item.name}`,
    url: "/my-vehicle/materials",
  }).catch(() => undefined);

  return approved;
}

/** Compañeros a quienes se les puede pasar material o herramientas (activos,
 * con material a su nombre, menos uno mismo). Abierto a los tecnicos: la
 * lista general de usuarios no lo esta. */
export async function listTransferRecipients(userId: string) {
  return prisma.user.findMany({
    where: { isActive: true, role: { in: MATERIAL_HOLDER_ROLES }, id: { not: userId } },
    select: { id: true, name: true, role: true },
    orderBy: { name: "asc" },
  });
}
