import { randomUUID } from "crypto";
import { MaterialRequestStatus } from "@prisma/client";
import { creditUserStockForDelivery } from "../stock/stock.service";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { notifyInventoryRoles, sendPushToUser } from "../../utils/push";
import type {
  CreateMaterialRequestBatchInput,
  CreateMaterialRequestInput,
  ListMaterialRequestsQuery,
  ResolveMaterialRequestInput,
} from "./material-requests.validators";

const materialRequestInclude = {
  requestedBy: { select: { id: true, name: true, role: true } },
  resolvedBy: { select: { id: true, name: true } },
  item: { select: { id: true, name: true, unit: true, type: true, photoUrl: true } },
  project: { select: { id: true, name: true } },
} as const;

// Desde donde se puede pasar a cada estado — PENDIENTE es el unico punto de
// entrada real (una solicitud recien creada), APROBADA puede pasar despues a
// ENTREGADA (entrega en un segundo momento); RECHAZADA/ENTREGADA son
// terminales (ENTREGADA ya desconto stock, resolver de nuevo lo duplicaria).
const ALLOWED_TRANSITIONS: Record<MaterialRequestStatus, MaterialRequestStatus[]> = {
  [MaterialRequestStatus.PENDIENTE]: [
    MaterialRequestStatus.APROBADA,
    MaterialRequestStatus.RECHAZADA,
    MaterialRequestStatus.ENTREGADA,
  ],
  [MaterialRequestStatus.APROBADA]: [MaterialRequestStatus.ENTREGADA],
  [MaterialRequestStatus.RECHAZADA]: [],
  [MaterialRequestStatus.ENTREGADA]: [],
};

async function getRequestOrThrow(requestId: string) {
  const request = await prisma.materialRequest.findUnique({ where: { id: requestId } });
  if (!request) {
    throw ApiError.notFound(ErrorCode.MATERIAL_REQUEST_NOT_FOUND, "Solicitud de material no encontrada");
  }
  return request;
}

export async function listMaterialRequests(filters: ListMaterialRequestsQuery) {
  return prisma.materialRequest.findMany({
    where: {
      ...(filters.status ? { status: filters.status } : {}),
    },
    include: materialRequestInclude,
    orderBy: { createdAt: "asc" },
  });
}

/** Historial propio del trabajador/supervisor que pidio — mas reciente primero
 * (a diferencia de la cola de trabajo, que es FIFO ascendente por createdAt). */
export async function listMyMaterialRequests(requesterId: string, filters: ListMaterialRequestsQuery) {
  return prisma.materialRequest.findMany({
    where: {
      requestedById: requesterId,
      ...(filters.status ? { status: filters.status } : {}),
    },
    include: materialRequestInclude,
    orderBy: { createdAt: "desc" },
  });
}

export async function createMaterialRequest(requesterId: string, input: CreateMaterialRequestInput) {
  if (input.itemId) {
    const item = await prisma.inventoryItem.findUnique({ where: { id: input.itemId }, select: { id: true } });
    if (!item) {
      throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
    }
  }

  if (input.projectId) {
    const project = await prisma.project.findUnique({ where: { id: input.projectId }, select: { id: true } });
    if (!project) {
      throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
    }
  }

  const created = await prisma.materialRequest.create({
    data: {
      requestedById: requesterId,
      itemId: input.itemId,
      itemNameFreeText: input.itemId ? undefined : input.itemNameFreeText,
      projectId: input.projectId,
      quantity: input.quantity,
      reason: input.reason,
    },
    include: materialRequestInclude,
  });

  void notifyNewMaterialRequest(created.requestedBy.name, created.project?.name ?? null, [
    `${created.quantity} ${created.item?.name ?? created.itemNameFreeText ?? ""}`.trim(),
  ]);

  return created;
}

/** Aviso a Mercaderista/Admin/Gerente de un pedido nuevo (una sola
 * notificacion por envio, aunque traiga varios materiales). */
async function notifyNewMaterialRequest(workerName: string, projectName: string | null, lines: string[]): Promise<void> {
  const summary = lines.length <= 2 ? lines.join(", ") : `${lines.slice(0, 2).join(", ")} y ${lines.length - 2} más`;
  await notifyInventoryRoles({
    title: "Solicitud de materiales",
    body: `${workerName}${projectName ? ` · ${projectName}` : ""}: ${summary}`,
    url: "/material-requests",
  }).catch((error) => {
    console.error("No se pudo notificar la solicitud de materiales:", error);
  });
}

/** Varias lineas de material en un solo envio: todas o ninguna (una sola
 * transaccion), con el mismo proyecto, motivo y batchId. */
export async function createMaterialRequestBatch(requesterId: string, input: CreateMaterialRequestBatchInput) {
  // Reenvio de un pedido ya guardado: devuelve el mismo, sin duplicar ni volver a avisar.
  if (input.batchId) {
    const existing = await prisma.materialRequest.findMany({
      where: { batchId: input.batchId, requestedById: requesterId },
      include: materialRequestInclude,
      orderBy: { createdAt: "asc" },
    });
    if (existing.length > 0) {
      return existing;
    }
  }

  const itemIds = [...new Set(input.items.map((line) => line.itemId).filter((id): id is string => Boolean(id)))];
  if (itemIds.length > 0) {
    const found = await prisma.inventoryItem.count({ where: { id: { in: itemIds } } });
    if (found !== itemIds.length) {
      throw ApiError.notFound(ErrorCode.INVENTORY_ITEM_NOT_FOUND, "Ítem de inventario no encontrado");
    }
  }

  if (input.projectId) {
    const project = await prisma.project.findUnique({ where: { id: input.projectId }, select: { id: true } });
    if (!project) {
      throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
    }
  }

  const batchId = input.batchId ?? randomUUID();
  const created = await prisma.$transaction(
    input.items.map((line) =>
      prisma.materialRequest.create({
        data: {
          requestedById: requesterId,
          itemId: line.itemId,
          itemNameFreeText: line.itemId ? undefined : line.itemNameFreeText,
          projectId: input.projectId,
          quantity: line.quantity,
          reason: input.reason ?? "",
          batchId,
        },
        include: materialRequestInclude,
      }),
    ),
  );

  void notifyNewMaterialRequest(
    created[0].requestedBy.name,
    created[0].project?.name ?? null,
    created.map((line) => `${line.quantity} ${line.item?.name ?? line.itemNameFreeText ?? ""}`.trim()),
  );

  return created;
}

/**
 * Al pasar a ENTREGADA con un item real del catalogo, descuenta stock con un
 * UPDATE atomico y condicional (updateMany con stockQuantity >= quantity en
 * el WHERE + decrement en el mismo UPDATE), no con un findUnique + update
 * separados. La version anterior (leer stockQuantity, calcular "remaining"
 * en JS, escribir) tenia una condicion de carrera real bajo READ COMMITTED
 * (el isolation level default de Postgres): dos resoluciones concurrentes
 * contra el MISMO item podian ambas leer el stock ANTES de que la otra
 * escribiera, ambas calcular un "remaining >= 0" con datos ya
 * desactualizados, y ambas escribir — un lost update que podia dejar el
 * stock negativo o mal contado. Con el UPDATE condicional, Postgres evalua
 * el WHERE y aplica el decrement en la misma sentencia (lock de fila
 * implicito): la segunda transaccion concurrente queda bloqueada hasta que
 * la primera confirma, y su propio WHERE se re-evalua contra el valor ya
 * actualizado — count === 0 significa "no habia stock suficiente en ese
 * momento", sin necesidad de SELECT ... FOR UPDATE explicito.
 */
export async function resolveMaterialRequest(
  resolverId: string,
  requestId: string,
  input: ResolveMaterialRequestInput,
) {
  const resolved = await applyMaterialRequestResolution(resolverId, requestId, input);

  // Avisa al trabajador que pidio (mismo patron que la tanqueada).
  const verdict: Record<string, string> = {
    APROBADA: "aprobada",
    RECHAZADA: "rechazada",
    ENTREGADA: "entregada",
  };
  sendPushToUser(resolved.requestedById, {
    title: `Solicitud de materiales ${verdict[resolved.status] ?? "actualizada"}`,
    body: `${resolved.quantity} ${resolved.item?.name ?? resolved.itemNameFreeText ?? ""}`.trim(),
    url: "/request-materials",
  }).catch((error) => {
    console.error(`No se pudo notificar al trabajador ${resolved.requestedById} de la resolucion:`, error);
  });

  return resolved;
}

async function applyMaterialRequestResolution(
  resolverId: string,
  requestId: string,
  input: ResolveMaterialRequestInput,
) {
  const existing = await getRequestOrThrow(requestId);

  if (!ALLOWED_TRANSITIONS[existing.status].includes(input.status)) {
    throw ApiError.forbidden(
      ErrorCode.INVALID_MATERIAL_REQUEST_TRANSITION,
      `No se puede pasar una solicitud ${existing.status} a ${input.status}`,
    );
  }

  const resolutionFields = {
    status: input.status,
    resolutionNote: input.resolutionNote,
    resolvedById: resolverId,
    resolvedAt: new Date(),
  };

  if (input.status !== MaterialRequestStatus.ENTREGADA || !existing.itemId) {
    return prisma.materialRequest.update({
      where: { id: requestId },
      data: resolutionFields,
      include: materialRequestInclude,
    });
  }

  return prisma.$transaction(async (tx) => {
    const item = await tx.inventoryItem.findUnique({ where: { id: existing.itemId! }, select: { id: true } });
    // El item pudo haberse borrado entre la creacion de la solicitud y su
    // resolucion — en ese caso no hay stock que descontar, se resuelve igual.
    if (!item) {
      return tx.materialRequest.update({
        where: { id: requestId },
        data: resolutionFields,
        include: materialRequestInclude,
      });
    }

    const decremented = await tx.inventoryItem.updateMany({
      where: { id: existing.itemId!, stockQuantity: { gte: existing.quantity } },
      data: { stockQuantity: { decrement: existing.quantity } },
    });
    if (decremented.count === 0) {
      const current = await tx.inventoryItem.findUnique({
        where: { id: existing.itemId! },
        select: { stockQuantity: true },
      });
      throw ApiError.badRequest(
        ErrorCode.INSUFFICIENT_STOCK,
        `No hay stock suficiente: quedan ${current?.stockQuantity ?? 0}, se pidieron ${existing.quantity}`,
      );
    }

    // Lo entregado queda a nombre del tecnico que lo pidio (y se registra la
    // entrega); lo que hay en su Ban se mueve aparte con las transferencias.
    await creditUserStockForDelivery(tx, {
      recipientId: existing.requestedById,
      deliveredById: resolverId,
      itemId: existing.itemId!,
      quantity: existing.quantity,
      projectId: existing.projectId,
    });

    return tx.materialRequest.update({
      where: { id: requestId },
      data: resolutionFields,
      include: materialRequestInclude,
    });
  });
}
