import { prisma } from "../../config/prisma";
import { arubaDateKey } from "../../utils/geo";
import type { ReportDocument } from "../reports/reportDocument";

/**
 * Historial de movimientos del inventario (para Mercaderista y gestion): de donde salio cada
 * material o herramienta, a quien fue, si lo aceptaron y a que hora. Junta
 * en una sola lista las distintas tablas de movimientos:
 * - ENTREGA: Deposito -> tecnico (MaterialDelivery)
 * - PASE: tecnico -> tecnico (UserMaterialTransfer)
 * - DEVOLUCION: tecnico -> Deposito (UserMaterialTransfer sin destinatario)
 * - BAN: Ban -> Ban / Deposito (MaterialTransfer, flujo anterior)
 * - HERRAMIENTA: entrega de herramienta del Deposito (ToolAssignment) y
 *   pase de herramienta (ToolTransferRequest)
 * - COMPRA: compra que entra al Deposito (InventoryPurchase)
 * - GASOLINA: tanqueada completada de un vehiculo (FuelLog), con su factura
 */
export const MOVEMENT_TYPES = ["ENTREGA", "PASE", "DEVOLUCION", "BAN", "HERRAMIENTA", "COMPRA", "GASOLINA"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const MOVEMENT_STATUSES = ["PENDIENTE", "ACEPTADA", "RECHAZADA", "DEVUELTA"] as const;
export type MovementStatus = (typeof MOVEMENT_STATUSES)[number];

const DEPOSIT = "Depósito";

export interface MovementRow {
  id: string;
  type: MovementType;
  /** Cuando se envio (ISO). */
  sentAt: string;
  /** Dia (Aruba) del envio. */
  day: string;
  item: { id: string; name: string; unit: string };
  quantity: number;
  from: string;
  to: string;
  /** Usuarios que intervienen (para filtrar por tecnico). */
  userIds: string[];
  sentBy: string | null;
  project: string | null;
  status: MovementStatus;
  /** Cuando se acepto/rechazo/devolvio (ISO). */
  resolvedAt: string | null;
  resolvedBy: string | null;
  note: string | null;
  /** Foto de la factura (compras y gasolina). */
  invoicePhotoUrl?: string | null;
}

export interface MovementFilters {
  from?: string;
  to?: string;
  type?: MovementType;
  status?: MovementStatus;
  userId?: string;
  q?: string;
}

function transferStatus(status: "PENDIENTE" | "APROBADA" | "RECHAZADA"): MovementStatus {
  return status === "APROBADA" ? "ACEPTADA" : status;
}

function vehicleLabel(vehicle: { plate: string; assignedTo?: { name: string } | null } | null): string | null {
  if (!vehicle) {
    return null;
  }
  return vehicle.assignedTo ? `Ban ${vehicle.plate} (${vehicle.assignedTo.name})` : `Ban ${vehicle.plate}`;
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Rango de instantes UTC para dias de Aruba (UTC-4 fijo). */
function instantRange(from?: string, to?: string) {
  return {
    ...(from ? { gte: new Date(`${from}T04:00:00.000Z`) } : {}),
    ...(to ? { lt: new Date(new Date(`${to}T04:00:00.000Z`).getTime() + 86_400_000) } : {}),
  };
}

const userName = { select: { id: true, name: true } } as const;
const itemSelect = { select: { id: true, name: true, unit: true } } as const;
const vehicleSelect = { select: { id: true, plate: true, assignedTo: { select: { id: true, name: true } } } } as const;

export async function listMovements(filters: MovementFilters = {}): Promise<MovementRow[]> {
  const range = instantRange(filters.from, filters.to);
  const wants = (type: MovementType) => !filters.type || filters.type === type;

  const [deliveries, userTransfers, vanTransfers, toolAssignments, toolTransfers, purchases, fuelLogs] = await Promise.all([
    wants("ENTREGA")
      ? prisma.materialDelivery.findMany({
          where: { createdAt: range },
          include: { item: itemSelect, toUser: userName, deliveredBy: userName, project: { select: { name: true } } },
        })
      : [],
    wants("PASE") || wants("DEVOLUCION")
      ? prisma.userMaterialTransfer.findMany({
          where: { requestedAt: range },
          include: { item: itemSelect, fromUser: userName, toUser: userName, resolvedBy: userName },
        })
      : [],
    wants("BAN")
      ? prisma.materialTransfer.findMany({
          where: { requestedAt: range },
          include: {
            item: itemSelect,
            fromVehicle: vehicleSelect,
            toVehicle: vehicleSelect,
            requestedBy: userName,
            resolvedBy: userName,
          },
        })
      : [],
    wants("HERRAMIENTA")
      ? prisma.toolAssignment.findMany({
          where: { assignedAt: range },
          include: { item: itemSelect, user: userName, vehicle: vehicleSelect },
        })
      : [],
    wants("HERRAMIENTA")
      ? prisma.toolTransferRequest.findMany({
          where: { requestedAt: range },
          include: {
            toolAssignment: { select: { item: itemSelect } },
            fromUser: userName,
            toUser: userName,
            fromVehicle: vehicleSelect,
            toVehicle: vehicleSelect,
          },
        })
      : [],
    wants("COMPRA")
      ? prisma.inventoryPurchase.findMany({
          where: { createdAt: range },
          include: { item: itemSelect, createdBy: userName },
        })
      : [],
    wants("GASOLINA")
      ? prisma.fuelLog.findMany({
          where: { createdAt: range },
          include: {
            vehicle: vehicleSelect,
            recordedBy: userName,
            fuelRequest: { select: { note: true, resolutionNote: true, requestedBy: userName } },
          },
        })
      : [],
  ]);

  const rows: MovementRow[] = [];

  for (const delivery of deliveries) {
    rows.push({
      id: `entrega-${delivery.id}`,
      type: "ENTREGA",
      sentAt: delivery.createdAt.toISOString(),
      day: arubaDateKey(delivery.createdAt),
      item: delivery.item,
      quantity: delivery.quantity,
      from: DEPOSIT,
      to: delivery.toUser.name,
      userIds: [delivery.toUser.id, delivery.deliveredBy.id],
      sentBy: delivery.deliveredBy.name,
      project: delivery.project?.name ?? null,
      status: transferStatus(delivery.status),
      // Entregas viejas (antes de pedir aceptacion) quedaban aprobadas al crearse.
      resolvedAt: (delivery.resolvedAt ?? (delivery.status === "APROBADA" ? delivery.createdAt : null))?.toISOString() ?? null,
      resolvedBy: delivery.status === "PENDIENTE" ? null : delivery.toUser.name,
      note: delivery.note,
    });
  }

  for (const transfer of userTransfers) {
    const type: MovementType = transfer.toUser ? "PASE" : "DEVOLUCION";
    if (!wants(type)) {
      continue;
    }
    rows.push({
      id: `pase-${transfer.id}`,
      type,
      sentAt: transfer.requestedAt.toISOString(),
      day: arubaDateKey(transfer.requestedAt),
      item: transfer.item,
      quantity: transfer.quantity,
      from: transfer.fromUser.name,
      to: transfer.toUser?.name ?? DEPOSIT,
      userIds: [transfer.fromUser.id, ...(transfer.toUser ? [transfer.toUser.id] : [])],
      sentBy: transfer.fromUser.name,
      project: null,
      status: transferStatus(transfer.status),
      resolvedAt: transfer.resolvedAt?.toISOString() ?? null,
      resolvedBy: transfer.resolvedBy?.name ?? null,
      note: [transfer.note, transfer.resolutionNote].filter(Boolean).join(" · ") || null,
    });
  }

  for (const transfer of vanTransfers) {
    rows.push({
      id: `ban-${transfer.id}`,
      type: "BAN",
      sentAt: transfer.requestedAt.toISOString(),
      day: arubaDateKey(transfer.requestedAt),
      item: transfer.item,
      quantity: transfer.quantity,
      from: vehicleLabel(transfer.fromVehicle) ?? "—",
      to: vehicleLabel(transfer.toVehicle) ?? DEPOSIT,
      userIds: [
        transfer.requestedBy.id,
        ...(transfer.fromVehicle.assignedTo ? [transfer.fromVehicle.assignedTo.id] : []),
        ...(transfer.toVehicle?.assignedTo ? [transfer.toVehicle.assignedTo.id] : []),
      ],
      sentBy: transfer.requestedBy.name,
      project: null,
      status: transferStatus(transfer.status),
      resolvedAt: transfer.resolvedAt?.toISOString() ?? null,
      resolvedBy: transfer.resolvedBy?.name ?? null,
      note: [transfer.note, transfer.resolutionNote].filter(Boolean).join(" · ") || null,
    });
  }

  for (const assignment of toolAssignments) {
    const holder = assignment.user?.name ?? vehicleLabel(assignment.vehicle) ?? "—";
    const status: MovementStatus = assignment.returnedAt
      ? "DEVUELTA"
      : assignment.pendingAcceptance
        ? "PENDIENTE"
        : "ACEPTADA";
    rows.push({
      id: `herramienta-${assignment.id}`,
      type: "HERRAMIENTA",
      sentAt: assignment.assignedAt.toISOString(),
      day: arubaDateKey(assignment.assignedAt),
      item: assignment.item,
      quantity: 1,
      from: DEPOSIT,
      to: holder,
      userIds: [
        ...(assignment.user ? [assignment.user.id] : []),
        ...(assignment.vehicle?.assignedTo ? [assignment.vehicle.assignedTo.id] : []),
      ],
      sentBy: null,
      project: null,
      status,
      resolvedAt: assignment.returnedAt?.toISOString() ?? null,
      resolvedBy: null,
      note: assignment.condition,
    });
  }

  for (const transfer of toolTransfers) {
    rows.push({
      id: `pase-herramienta-${transfer.id}`,
      type: "HERRAMIENTA",
      sentAt: transfer.requestedAt.toISOString(),
      day: arubaDateKey(transfer.requestedAt),
      item: transfer.toolAssignment.item,
      quantity: 1,
      from: transfer.fromUser?.name ?? vehicleLabel(transfer.fromVehicle) ?? DEPOSIT,
      to: transfer.toUser?.name ?? vehicleLabel(transfer.toVehicle) ?? DEPOSIT,
      userIds: [
        ...(transfer.fromUser ? [transfer.fromUser.id] : []),
        ...(transfer.toUser ? [transfer.toUser.id] : []),
        ...(transfer.fromVehicle?.assignedTo ? [transfer.fromVehicle.assignedTo.id] : []),
        ...(transfer.toVehicle?.assignedTo ? [transfer.toVehicle.assignedTo.id] : []),
      ],
      sentBy: transfer.fromUser?.name ?? null,
      project: null,
      status: transferStatus(transfer.status),
      resolvedAt: transfer.resolvedAt?.toISOString() ?? null,
      resolvedBy: transfer.status === "PENDIENTE" ? null : (transfer.toUser?.name ?? transfer.toVehicle?.assignedTo?.name ?? null),
      note: transfer.resolutionNote,
    });
  }

  for (const purchase of purchases) {
    const price = purchase.unitPrice != null ? `Precio: ${purchase.unitPrice.toFixed(2)} c/u` : null;
    rows.push({
      id: `compra-${purchase.id}`,
      type: "COMPRA",
      sentAt: purchase.createdAt.toISOString(),
      day: arubaDateKey(purchase.createdAt),
      item: purchase.item,
      quantity: purchase.quantity,
      from: purchase.supplier ?? "Compra",
      to: DEPOSIT,
      userIds: [purchase.createdBy.id],
      sentBy: purchase.createdBy.name,
      project: null,
      status: "ACEPTADA",
      resolvedAt: purchase.createdAt.toISOString(),
      resolvedBy: purchase.createdBy.name,
      note: [price, purchase.note].filter(Boolean).join(" · ") || null,
      invoicePhotoUrl: purchase.invoicePhotoUrl,
    });
  }

  for (const log of fuelLogs) {
    const requestedBy = log.fuelRequest?.requestedBy ?? null;
    rows.push({
      id: `gasolina-${log.id}`,
      type: "GASOLINA",
      sentAt: log.createdAt.toISOString(),
      day: arubaDateKey(log.date),
      item: { id: "gasolina", name: "Gasolina", unit: "tanqueada" },
      quantity: 1,
      from: "Gasolinera",
      to: vehicleLabel(log.vehicle) ?? "Vehículo",
      userIds: [log.recordedBy.id, ...(requestedBy ? [requestedBy.id] : []), ...(log.vehicle.assignedTo ? [log.vehicle.assignedTo.id] : [])],
      sentBy: log.recordedBy.name,
      project: null,
      status: "ACEPTADA",
      resolvedAt: log.createdAt.toISOString(),
      resolvedBy: log.recordedBy.name,
      note: [`Costo: AWG ${log.cost.toFixed(2)}`, log.fuelRequest?.resolutionNote].filter(Boolean).join(" · "),
      invoicePhotoUrl: log.invoicePhotoUrl,
    });
  }

  const query = filters.q ? normalize(filters.q.trim()) : "";
  return rows
    .filter((row) => !filters.status || row.status === filters.status)
    .filter((row) => !filters.userId || row.userIds.includes(filters.userId))
    .filter(
      (row) =>
        !query ||
        normalize([row.item.name, row.from, row.to, row.sentBy ?? "", row.project ?? "", row.note ?? ""].join(" ")).includes(query),
    )
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

const TYPE_LABEL: Record<MovementType, string> = {
  ENTREGA: "Entrega del Depósito",
  PASE: "Pase entre técnicos",
  DEVOLUCION: "Devolución al Depósito",
  BAN: "Movimiento de Ban",
  HERRAMIENTA: "Herramienta",
  COMPRA: "Compra",
  GASOLINA: "Gasolina",
};

const STATUS_LABEL: Record<MovementStatus, string> = {
  PENDIENTE: "Pendiente",
  ACEPTADA: "Aceptada",
  RECHAZADA: "Rechazada",
  DEVUELTA: "Devuelta",
};

const DATE_TIME = new Intl.DateTimeFormat("es", {
  timeZone: "America/Aruba",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function formatDateTime(iso: string | null): string {
  return iso ? DATE_TIME.format(new Date(iso)) : "—";
}

export async function movementsReport(filters: MovementFilters): Promise<ReportDocument> {
  const rows = await listMovements(filters);
  const count = (status: MovementStatus) => rows.filter((row) => row.status === status).length;
  return {
    title: "Movimientos de inventario",
    subtitle: "Compras, entregas, pases, devoluciones y herramientas: de dónde a dónde, si se aceptaron y a qué hora.",
    generatedAt: new Date(),
    summary: [
      { label: "Período", value: filters.from || filters.to ? `${filters.from ?? "…"} al ${filters.to ?? "…"}` : "Todo" },
      ...(filters.type ? [{ label: "Tipo", value: TYPE_LABEL[filters.type] }] : []),
      { label: "Movimientos", value: String(rows.length) },
      { label: "Aceptados", value: String(count("ACEPTADA")) },
      { label: "Pendientes", value: String(count("PENDIENTE")) },
      { label: "Rechazados", value: String(count("RECHAZADA")) },
    ],
    sections: [
      {
        title: "Movimientos",
        columns: ["Enviado", "Tipo", "Material", "Cantidad", "De", "Para", "Proyecto", "Estado", "Aceptado/rechazado", "Por", "Nota"],
        rows: rows.map((row) => [
          formatDateTime(row.sentAt),
          TYPE_LABEL[row.type],
          row.item.name,
          `${row.quantity} ${row.item.unit}`,
          row.from,
          row.to,
          row.project ?? "",
          STATUS_LABEL[row.status],
          formatDateTime(row.resolvedAt),
          row.resolvedBy ?? "",
          row.note ?? "",
        ]),
      },
    ],
  };
}
