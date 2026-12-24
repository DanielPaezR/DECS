import { InventoryItemType, MaterialRequestStatus } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { deleteImage, INVENTORY_PHOTOS_FOLDER, uploadImage } from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import type {
  CreateInventoryItemInput,
  FolderBodyInput,
  ListInventoryQuery,
  MoveItemsInput,
  UpdateInventoryItemInput,
} from "./inventory.validators";

async function getItemOrThrow(itemId: string) {
  const item = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
  if (!item) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }
  return item;
}

/** El precio solo lo ven los roles de inventario y gerencia: al resto (tecnicos,
 * supervisores) se les quita antes de responder. */
export function stripPrice<T extends { price?: unknown }>(item: T, canSeePrice: boolean): T {
  if (canSeePrice) {
    return item;
  }
  const { price: _price, ...rest } = item;
  return rest as T;
}

export async function listInventory(filters: ListInventoryQuery) {
  return prisma.inventoryItem.findMany({
    where: {
      ...(filters.type ? { type: filters.type } : {}),
      ...(filters.folderId ? { folderId: filters.folderId } : {}),
    },
    orderBy: { name: "asc" },
  });
}

async function getFolderOrThrow(folderId: string) {
  const folder = await prisma.inventoryFolder.findUnique({ where: { id: folderId } });
  if (!folder) {
    throw ApiError.notFound(ErrorCode.INVENTORY_FOLDER_NOT_FOUND, "Carpeta no encontrada");
  }
  return folder;
}

/** Carpeta madre. Se crea si no existe (instalaciones nuevas / tests). */
export async function getDepositFolder() {
  const existing = await prisma.inventoryFolder.findFirst({ where: { isDeposit: true } });
  if (existing) {
    return existing;
  }
  return prisma.inventoryFolder.create({ data: { name: "Depósito", isDeposit: true } });
}

export async function listFolders() {
  await getDepositFolder();
  const folders = await prisma.inventoryFolder.findMany({
    orderBy: [{ isDeposit: "desc" }, { name: "asc" }],
    include: { _count: { select: { items: true } } },
  });
  return folders.map(({ _count, ...folder }) => ({ ...folder, itemCount: _count.items }));
}

/** Borra una foto de Cloudinary sin tumbar la respuesta si falla. */
async function deletePhotoBestEffort(publicId: string | null, context: string): Promise<void> {
  if (!publicId) {
    return;
  }
  try {
    await deleteImage(publicId);
  } catch (error) {
    console.error(`No se pudo borrar la foto de ${context} (public_id ${publicId}):`, error);
  }
}

export async function createFolder(input: FolderBodyInput, photo?: Express.Multer.File) {
  let photoFields: { photoUrl?: string; photoPublicId?: string } = {};
  if (photo) {
    const uploaded = await uploadImage(photo.buffer, { folder: INVENTORY_PHOTOS_FOLDER });
    photoFields = { photoUrl: uploaded.url, photoPublicId: uploaded.publicId };
  }
  return prisma.inventoryFolder.create({ data: { name: input.name, emoji: input.emoji || null, ...photoFields } });
}

export async function renameFolder(folderId: string, input: FolderBodyInput, photo?: Express.Multer.File) {
  const folder = await getFolderOrThrow(folderId);
  if (folder.isDeposit) {
    throw ApiError.conflict(ErrorCode.INVENTORY_FOLDER_PROTECTED, "La carpeta Depósito no se puede renombrar");
  }

  let photoFields: { photoUrl?: string | null; photoPublicId?: string | null } = {};
  if (photo) {
    const uploaded = await uploadImage(photo.buffer, { folder: INVENTORY_PHOTOS_FOLDER });
    photoFields = { photoUrl: uploaded.url, photoPublicId: uploaded.publicId };
  } else if (input.removePhoto) {
    photoFields = { photoUrl: null, photoPublicId: null };
  }

  const updated = await prisma.inventoryFolder.update({
    where: { id: folderId },
    data: {
      name: input.name,
      ...(input.emoji !== undefined ? { emoji: input.emoji || null } : {}),
      ...photoFields,
    },
  });
  if (Object.keys(photoFields).length > 0) {
    await deletePhotoBestEffort(folder.photoPublicId, `la carpeta ${folderId}`);
  }
  return updated;
}

/** Una carpeta con items no se borra (no se pierden ni quedan huerfanos):
 * primero hay que moverlos. */
/**
 * Elimina una carpeta. Vacia, siempre. Con items, solo con `emptyIt`: nada se
 * borra, todo pasa al Deposito (las herramientas son del catalogo con su
 * cantidad; las unidades que tiene un tecnico siguen a su nombre).
 */
export async function deleteFolder(folderId: string, options: { emptyIt?: boolean } = {}) {
  const folder = await getFolderOrThrow(folderId);
  if (folder.isDeposit) {
    throw ApiError.conflict(ErrorCode.INVENTORY_FOLDER_PROTECTED, "La carpeta Depósito no se puede eliminar");
  }
  const itemCount = await prisma.inventoryItem.count({ where: { folderId } });
  if (itemCount > 0 && !options.emptyIt) {
    throw ApiError.conflict(ErrorCode.INVENTORY_FOLDER_NOT_EMPTY, "La carpeta tiene ítems: muévelos antes de eliminarla");
  }
  const deposit = await getDepositFolder();
  await prisma.$transaction(async (tx) => {
    if (itemCount > 0) {
      await tx.inventoryItem.updateMany({ where: { folderId }, data: { folderId: deposit.id } });
    }
    await tx.inventoryFolder.delete({ where: { id: folderId } });
  });
  await deletePhotoBestEffort(folder.photoPublicId, `la carpeta eliminada ${folderId}`);
}

export async function moveItems(input: MoveItemsInput) {
  await getFolderOrThrow(input.folderId);
  const result = await prisma.inventoryItem.updateMany({
    where: { id: { in: input.itemIds } },
    data: { folderId: input.folderId },
  });
  return { moved: result.count };
}

export async function createInventoryItem(input: CreateInventoryItemInput, photo?: Express.Multer.File) {
  let photoFields: { photoUrl?: string; photoPublicId?: string } = {};
  if (photo) {
    const uploaded = await uploadImage(photo.buffer, { folder: INVENTORY_PHOTOS_FOLDER });
    photoFields = { photoUrl: uploaded.url, photoPublicId: uploaded.publicId };
  }
  if (input.folderId) {
    await getFolderOrThrow(input.folderId);
  }
  const folderId = input.folderId ?? (await getDepositFolder()).id;
  return prisma.inventoryItem.create({ data: { ...input, folderId, ...photoFields } });
}

export async function updateInventoryItem(itemId: string, input: UpdateInventoryItemInput, photo?: Express.Multer.File) {
  const existing = await getItemOrThrow(itemId);
  if (input.folderId) {
    await getFolderOrThrow(input.folderId);
  }

  let photoFields: { photoUrl?: string; photoPublicId?: string } = {};
  if (photo) {
    const uploaded = await uploadImage(photo.buffer, { folder: INVENTORY_PHOTOS_FOLDER });
    photoFields = { photoUrl: uploaded.url, photoPublicId: uploaded.publicId };
    // Best-effort: la foto ya se subio y el item se va a actualizar igual, un
    // fallo limpiando la anterior en Cloudinary no debe tumbar la respuesta
    // (mismo criterio que auth.service.ts::updateProfile).
    if (existing.photoPublicId) {
      try {
        await deleteImage(existing.photoPublicId);
      } catch (error) {
        console.error(`No se pudo borrar la foto anterior del ítem ${itemId} (public_id ${existing.photoPublicId}):`, error);
      }
    }
  }

  return prisma.inventoryItem.update({ where: { id: itemId }, data: { ...input, ...photoFields } });
}

/** No se puede borrar un ítem con herramientas activas (returnedAt null) o
 * pedidos de material todavía pendientes — ambos dependen de esa fila para
 * seguir teniendo sentido como registro.
 *
 * Nota: tambien se bloquea si hay ToolAssignment YA DEVUELTAS — no solo las
 * activas. La FK de ToolAssignment.item es Restrict a proposito (para no
 * perder el historial de quien tuvo una herramienta), y Postgres no permite
 * un Restrict condicional ("solo si returnedAt es null"); permitir borrar acá
 * y dejar que el error de foreign key lo bloquee mas abajo terminaria en un
 * 500 sin traducir, no en el "error claro" pedido. Mas estricto que el
 * pedido original, pero es la unica forma de garantizar un error legible en
 * vez de un crash. */
/**
 * Borra el item de todo lado: stock de tecnicos y Bans, usos en proyectos,
 * entregas, pases, compras y herramientas asignadas (con sus reportes y
 * traspasos, en cascada). Las solicitudes de material quedan con el nombre
 * escrito (itemId SetNull). Pensado para items duplicados; no se puede deshacer.
 */
export async function deleteInventoryItemEverywhere(itemId: string) {
  const existing = await getItemOrThrow(itemId);
  await prisma.$transaction([
    prisma.toolAssignment.deleteMany({ where: { itemId } }),
    prisma.materialUsage.deleteMany({ where: { itemId } }),
    prisma.materialDelivery.deleteMany({ where: { itemId } }),
    prisma.userMaterialTransfer.deleteMany({ where: { itemId } }),
    prisma.materialTransfer.deleteMany({ where: { itemId } }),
    prisma.userMaterialStock.deleteMany({ where: { itemId } }),
    prisma.vehicleMaterialStock.deleteMany({ where: { itemId } }),
    prisma.inventoryPurchase.deleteMany({ where: { itemId } }),
    prisma.inventoryItem.delete({ where: { id: itemId } }),
  ]);
  if (existing.photoPublicId) {
    try {
      await deleteImage(existing.photoPublicId);
    } catch (error) {
      console.error(`No se pudo borrar la foto del ítem eliminado ${itemId} (public_id ${existing.photoPublicId}):`, error);
    }
  }
}

export async function deleteInventoryItem(itemId: string) {
  const existing = await getItemOrThrow(itemId);

  const anyAssignment = await prisma.toolAssignment.findFirst({
    where: { itemId },
    select: { id: true, returnedAt: true },
  });
  if (anyAssignment) {
    throw ApiError.conflict(
      ErrorCode.INVENTORY_ITEM_HAS_ACTIVE_ASSIGNMENTS,
      anyAssignment.returnedAt === null
        ? "No se puede eliminar: hay herramientas de este ítem asignadas sin devolver"
        : "No se puede eliminar: este ítem tiene historial de herramientas asignadas",
    );
  }

  // Filas de stock en 0 ya no cuentan para nada: se limpian para que la FK no estorbe.
  await Promise.all([
    prisma.userMaterialStock.deleteMany({ where: { itemId, quantity: { lte: 0 } } }),
    prisma.vehicleMaterialStock.deleteMany({ where: { itemId, quantity: { lte: 0 } } }),
  ]);
  const [deliveries, usages, userStocks, vehicleStocks, purchases] = await Promise.all([
    prisma.materialDelivery.count({ where: { itemId } }),
    prisma.materialUsage.count({ where: { itemId } }),
    prisma.userMaterialStock.count({ where: { itemId, quantity: { gt: 0 } } }),
    prisma.vehicleMaterialStock.count({ where: { itemId, quantity: { gt: 0 } } }),
    prisma.inventoryPurchase.count({ where: { itemId } }),
  ]);
  if (deliveries + usages + userStocks + vehicleStocks + purchases > 0) {
    throw ApiError.conflict(
      ErrorCode.INVENTORY_ITEM_HAS_HISTORY,
      "No se puede eliminar: este ítem tiene compras, entregas, usos en proyectos o stock en técnicos o Bans",
    );
  }

  const pendingRequest = await prisma.materialRequest.findFirst({
    where: { itemId, status: MaterialRequestStatus.PENDIENTE },
    select: { id: true },
  });
  if (pendingRequest) {
    throw ApiError.conflict(
      ErrorCode.INVENTORY_ITEM_HAS_PENDING_REQUESTS,
      "No se puede eliminar: hay solicitudes de material pendientes para este ítem",
    );
  }

  await prisma.inventoryItem.delete({ where: { id: itemId } });

  if (existing.photoPublicId) {
    try {
      await deleteImage(existing.photoPublicId);
    } catch (error) {
      console.error(`No se pudo borrar la foto del ítem eliminado ${itemId} (public_id ${existing.photoPublicId}):`, error);
    }
  }
}
