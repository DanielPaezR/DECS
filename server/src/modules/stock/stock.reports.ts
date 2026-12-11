import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { arubaDateKey } from "../../utils/geo";
import {
  formatCurrencyForReport,
  formatDateForReport,
  renderReportPdf,
  renderReportXlsx,
  type ReportDocument,
} from "../reports/reportDocument";
import { getProjectUsageDetail, getTechnicianDetail } from "./stock.views";
import { listDeliveries } from "./stock.service";
import { movementsReport } from "./stock.movements";
import type { ExportQuery } from "./stock.validators";
import { INVENTORY_HOLDER_ROLES } from "./holders";

const SOURCE_LABEL = { PERSONAL: "Personal", VEHICLE: "Ban", DEPOSIT: "Depósito" } as const;

function money(value: unknown): string {
  return value == null ? "—" : formatCurrencyForReport(Number(value));
}

function lineTotal(quantity: number, unitPrice: unknown): string {
  return unitPrice == null ? "—" : formatCurrencyForReport(quantity * Number(unitPrice));
}

function slug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

async function folderReport(folderId: string): Promise<ReportDocument> {
  const folder = await prisma.inventoryFolder.findUnique({ where: { id: folderId } });
  if (!folder) {
    throw ApiError.notFound(ErrorCode.INVENTORY_FOLDER_NOT_FOUND, "Carpeta no encontrada");
  }
  const items = await prisma.inventoryItem.findMany({ where: { folderId }, orderBy: { name: "asc" } });
  const totalValue = items.reduce((sum, item) => sum + item.stockQuantity * Number(item.price ?? 0), 0);

  return {
    title: `Inventario — ${folder.name}`,
    subtitle: "Ítems de la carpeta con su cantidad y valor.",
    generatedAt: new Date(),
    summary: [
      { label: "Carpeta", value: folder.name },
      { label: "Ítems", value: String(items.length) },
      { label: "Valor total", value: formatCurrencyForReport(totalValue) },
    ],
    sections: [
      {
        title: "Ítems",
        columns: ["Nombre", "Tipo", "Unidad", "Cantidad", "Precio unitario", "Valor"],
        rows: items.map((item) => [
          item.name,
          item.type === "HERRAMIENTA" ? "Herramienta" : "Material",
          item.unit,
          String(item.stockQuantity),
          money(item.price),
          lineTotal(item.stockQuantity, item.price),
        ]),
      },
    ],
  };
}

async function generalReport(): Promise<ReportDocument> {
  const [items, technicians] = await Promise.all([
    prisma.inventoryItem.findMany({ include: { folder: true }, orderBy: [{ folder: { name: "asc" } }, { name: "asc" }] }),
    prisma.user.findMany({
      where: { isActive: true, role: { in: INVENTORY_HOLDER_ROLES } },
      select: {
        name: true,
        materialStocks: { where: { quantity: { gt: 0 } }, select: { quantity: true } },
        toolAssignments: { where: { returnedAt: null }, select: { id: true } },
      },
      orderBy: { name: "asc" },
    }),
  ]);
  const totalValue = items.reduce((sum, item) => sum + item.stockQuantity * Number(item.price ?? 0), 0);

  return {
    title: "Inventario general",
    subtitle: "Todas las carpetas y lo que tiene cada técnico a su nombre.",
    generatedAt: new Date(),
    summary: [
      { label: "Ítems", value: String(items.length) },
      { label: "Valor en depósito y carpetas", value: formatCurrencyForReport(totalValue) },
    ],
    sections: [
      {
        title: "Inventario por carpeta",
        columns: ["Carpeta", "Nombre", "Tipo", "Unidad", "Cantidad", "Precio unitario", "Valor"],
        rows: items.map((item) => [
          item.folder?.name ?? "—",
          item.name,
          item.type === "HERRAMIENTA" ? "Herramienta" : "Material",
          item.unit,
          String(item.stockQuantity),
          money(item.price),
          lineTotal(item.stockQuantity, item.price),
        ]),
      },
      {
        title: "Por técnico",
        columns: ["Técnico", "Herramientas", "Materiales distintos a su nombre"],
        rows: technicians.map((tech) => [tech.name, String(tech.toolAssignments.length), String(tech.materialStocks.length)]),
      },
    ],
  };
}

async function projectReport(projectId: string, from?: string, to?: string): Promise<ReportDocument> {
  const full = await getProjectUsageDetail(projectId);
  // Rango opcional (YYYY-MM-DD, dias de Aruba): el mismo filtro de dias de la pantalla.
  const usages = full.usages.filter((usage) => {
    const day = arubaDateKey(usage.createdAt);
    return (!from || day >= from) && (!to || day <= to);
  });
  const totalsByItem = new Map<string, { item: (typeof usages)[number]["item"]; quantity: number; cost: number }>();
  for (const usage of usages) {
    const entry = totalsByItem.get(usage.item.id) ?? { item: usage.item, quantity: 0, cost: 0 };
    entry.quantity += usage.quantity;
    entry.cost += usage.unitPrice ? usage.quantity * Number(usage.unitPrice) : 0;
    totalsByItem.set(usage.item.id, entry);
  }
  const detail = from || to
    ? {
        ...full,
        usages,
        totals: [...totalsByItem.values()].sort((a, b) => a.item.name.localeCompare(b.item.name)),
        totalCost: [...totalsByItem.values()].reduce((sum, entry) => sum + entry.cost, 0),
      }
    : full;
  return {
    title: `Material usado — ${detail.project.name}`,
    subtitle: "Materiales que los trabajadores marcaron como usados en este proyecto.",
    generatedAt: new Date(),
    summary: [
      { label: "Proyecto", value: detail.project.name },
      ...(from || to ? [{ label: "Periodo", value: from === to ? from! : `${from ?? "…"} → ${to ?? "…"}` }] : []),
      { label: "Registros", value: String(detail.usages.length) },
      { label: "Costo total", value: formatCurrencyForReport(detail.totalCost) },
    ],
    sections: [
      {
        title: "Por material",
        columns: ["Material", "Unidad", "Cantidad", "Costo"],
        rows: detail.totals.map((entry) => [
          entry.item.name,
          entry.item.unit,
          String(entry.quantity),
          formatCurrencyForReport(entry.cost),
        ]),
      },
      {
        title: "Detalle",
        columns: ["Fecha", "Material", "Cantidad", "Usado por", "Actividad", "Origen", "Costo", "Nota"],
        rows: detail.usages.map((usage) => [
          formatDateForReport(usage.createdAt),
          usage.item.name,
          `${usage.quantity} ${usage.item.unit}`,
          usage.usedBy.name,
          usage.activity?.title ?? "—",
          SOURCE_LABEL[usage.source] + (usage.vehicle ? ` (${usage.vehicle.plate})` : ""),
          lineTotal(usage.quantity, usage.unitPrice),
          usage.note ?? "",
        ]),
      },
    ],
  };
}

async function technicianReport(userId: string, from?: string, to?: string): Promise<ReportDocument> {
  const detail = await getTechnicianDetail(userId);
  const deliveries = await listDeliveries({ userId, from, to });

  return {
    title: `Técnico — ${detail.user.name}`,
    subtitle: "Herramientas, materiales a su nombre, material en su Ban y entregas recibidas.",
    generatedAt: new Date(),
    summary: [
      { label: "Técnico", value: detail.user.name },
      { label: "Herramientas", value: String(detail.tools.length) },
      { label: "Materiales a su nombre", value: String(detail.materials.length) },
      ...(from || to ? [{ label: "Período de entregas", value: `${from ?? "…"} al ${to ?? "…"}` }] : []),
    ],
    sections: [
      {
        title: "Herramientas",
        columns: ["Herramienta", "Asignada", "Condición"],
        rows: detail.tools.map((tool) => [tool.item.name, formatDateForReport(tool.assignedAt), tool.condition ?? ""]),
      },
      {
        title: "Materiales a su nombre",
        columns: ["Material", "Unidad", "Cantidad", "Valor"],
        rows: detail.materials.map((stock) => [
          stock.item.name,
          stock.item.unit,
          String(stock.quantity),
          lineTotal(stock.quantity, stock.item.price),
        ]),
      },
      {
        title: "En su Ban",
        columns: ["Ban", "Material", "Unidad", "Cantidad"],
        rows: detail.vehicles.flatMap((vehicle) =>
          vehicle.materials.map((stock) => [vehicle.plate, stock.item.name, stock.item.unit, String(stock.quantity)]),
        ),
      },
      {
        title: "Entregas recibidas",
        columns: ["Fecha", "Material", "Cantidad", "Proyecto", "Entregó", "Nota"],
        rows: deliveries.map((delivery) => [
          formatDateForReport(delivery.createdAt),
          delivery.item.name,
          `${delivery.quantity} ${delivery.item.unit}`,
          delivery.project?.name ?? "",
          delivery.deliveredBy.name,
          delivery.note ?? "",
        ]),
      },
      {
        title: "Material usado en proyectos",
        columns: ["Fecha", "Proyecto", "Material", "Cantidad"],
        rows: detail.usages.map((usage) => [
          formatDateForReport(usage.createdAt),
          usage.project.name,
          usage.item.name,
          `${usage.quantity} ${usage.item.unit}`,
        ]),
      },
    ],
  };
}

async function deliveriesReport(from?: string, to?: string): Promise<ReportDocument> {
  const deliveries = await listDeliveries({ from, to });
  return {
    title: "Entregas de material",
    subtitle: "Material entregado desde el depósito a los técnicos.",
    generatedAt: new Date(),
    summary: [
      { label: "Período", value: from || to ? `${from ?? "…"} al ${to ?? "…"}` : "Todo" },
      { label: "Entregas", value: String(deliveries.length) },
    ],
    sections: [
      {
        title: "Entregas",
        columns: ["Fecha", "Técnico", "Material", "Cantidad", "Proyecto", "Valor", "Entregó", "Nota"],
        rows: deliveries.map((delivery) => [
          formatDateForReport(delivery.createdAt),
          delivery.toUser.name,
          delivery.item.name,
          `${delivery.quantity} ${delivery.item.unit}`,
          delivery.project?.name ?? "",
          lineTotal(delivery.quantity, delivery.unitPrice),
          delivery.deliveredBy.name,
          delivery.note ?? "",
        ]),
      },
    ],
  };
}

function requireId(query: ExportQuery): string {
  if (!query.id) {
    throw ApiError.badRequest(ErrorCode.VALIDATION_ERROR, "Falta indicar cuál (id) para este informe");
  }
  return query.id;
}

/** Arma el informe pedido (carpeta, proyecto, tecnico, entregas o general) y lo
 * devuelve ya como archivo Excel o PDF. */
export async function generateStockExport(query: ExportQuery) {
  let doc: ReportDocument;
  switch (query.scope) {
    case "folder":
      doc = await folderReport(requireId(query));
      break;
    case "project":
      doc = await projectReport(requireId(query), query.from, query.to);
      break;
    case "technician":
      doc = await technicianReport(requireId(query), query.from, query.to);
      break;
    case "deliveries":
      doc = await deliveriesReport(query.from, query.to);
      break;
    case "movements":
      doc = await movementsReport({
        from: query.from,
        to: query.to,
        type: query.type,
        status: query.status,
        userId: query.userId,
        q: query.q,
      });
      break;
    default:
      doc = await generalReport();
  }

  const filename = `${slug(doc.title)}-${arubaDateKey()}.${query.format}`;
  if (query.format === "pdf") {
    return { buffer: await renderReportPdf(doc), contentType: "application/pdf", filename };
  }
  return {
    buffer: await renderReportXlsx(doc),
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    filename,
  };
}
