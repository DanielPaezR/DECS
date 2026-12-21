import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { deleteImage, INVENTORY_INVOICES_FOLDER, uploadImage } from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { randomUUID } from "node:crypto";
import type { CreatePurchaseBatchInput, CreatePurchaseInput, ListPurchasesQuery } from "./inventory.validators";

const purchaseInclude = {
  item: { select: { id: true, name: true, unit: true, type: true } },
  createdBy: { select: { id: true, name: true } },
} as const;

/**
 * "Agregar compra": se compro mas de algo que ya esta en el inventario. Suma
 * la cantidad al stock del item (Deposito), deja el precio de esta compra
 * como precio del item y guarda la factura, en vez de crear un item repetido.
 */
export async function createPurchase(
  userId: string,
  itemId: string,
  input: CreatePurchaseInput,
  invoicePhoto?: Express.Multer.File,
) {
  const { purchases, items } = await createPurchaseBatch(
    userId,
    { lines: [{ itemId, quantity: input.quantity, unitPrice: input.unitPrice }], supplier: input.supplier, note: input.note },
    invoicePhoto,
  );
  return { purchase: purchases[0], item: items[0] };
}

/** Una compra con varios items (cable, tomas, switches...) y una sola
 * factura: cada linea suma a su item; todas comparten factura, proveedor y
 * nota. Si el mismo item viene en dos lineas, se suma dos veces. */
export async function createPurchaseBatch(
  userId: string,
  input: CreatePurchaseBatchInput,
  invoicePhoto?: Express.Multer.File,
) {
  const itemIds = [...new Set(input.lines.map((line) => line.itemId))];
  const found = await prisma.inventoryItem.count({ where: { id: { in: itemIds } } });
  if (found !== itemIds.length) {
    throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
  }

  const uploaded = invoicePhoto ? await uploadImage(invoicePhoto.buffer, { folder: INVENTORY_INVOICES_FOLDER }) : null;
  const batchId = randomUUID();

  try {
    return await prisma.$transaction(async (tx) => {
      const purchases = [];
      const items = [];
      for (const line of input.lines) {
        purchases.push(
          await tx.inventoryPurchase.create({
            data: {
              itemId: line.itemId,
              quantity: line.quantity,
              unitPrice: line.unitPrice ?? null,
              supplier: input.supplier ?? null,
              note: input.note ?? null,
              invoicePhotoUrl: uploaded?.url ?? null,
              invoicePhotoPublicId: uploaded?.publicId ?? null,
              batchId,
              createdById: userId,
            },
            include: purchaseInclude,
          }),
        );
        items.push(
          await tx.inventoryItem.update({
            where: { id: line.itemId },
            data: {
              stockQuantity: { increment: line.quantity },
              ...(line.unitPrice != null ? { price: new Prisma.Decimal(line.unitPrice) } : {}),
            },
          }),
        );
      }
      return { purchases, items };
    });
  } catch (error) {
    if (uploaded) {
      await deleteImage(uploaded.publicId).catch(() => undefined);
    }
    throw error;
  }
}

export async function listPurchases(query: ListPurchasesQuery) {
  return prisma.inventoryPurchase.findMany({
    where: query.itemId ? { itemId: query.itemId } : {},
    include: purchaseInclude,
    orderBy: { createdAt: "desc" },
    take: query.limit ?? 50,
  });
}

/** Borrar una compra cargada por error: resta lo que habia sumado. Si ese
 * material ya salio del Deposito (no queda suficiente), no se puede. */
export async function deletePurchase(purchaseId: string) {
  const purchase = await prisma.inventoryPurchase.findUnique({ where: { id: purchaseId } });
  if (!purchase) {
    throw ApiError.notFound(ErrorCode.INVENTORY_PURCHASE_NOT_FOUND, "Compra no encontrada");
  }
  await prisma.$transaction(async (tx) => {
    const result = await tx.inventoryItem.updateMany({
      where: { id: purchase.itemId, stockQuantity: { gte: purchase.quantity } },
      data: { stockQuantity: { decrement: purchase.quantity } },
    });
    if (result.count === 0) {
      throw ApiError.conflict(
        ErrorCode.INVENTORY_PURCHASE_STOCK_USED,
        "No se puede borrar: parte de esta compra ya salió del Depósito",
      );
    }
    await tx.inventoryPurchase.delete({ where: { id: purchaseId } });
  });
  // La factura se comparte entre las lineas de una misma compra: se borra
  // solo cuando ya no queda ninguna que la use.
  const stillUsed = purchase.invoicePhotoPublicId
    ? await prisma.inventoryPurchase.count({ where: { invoicePhotoPublicId: purchase.invoicePhotoPublicId } })
    : 0;
  if (purchase.invoicePhotoPublicId && stillUsed === 0) {
    await deleteImage(purchase.invoicePhotoPublicId).catch((error) =>
      console.error(`No se pudo borrar la factura de la compra ${purchaseId}:`, error),
    );
  }
}
