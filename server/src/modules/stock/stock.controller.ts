import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as stockService from "./stock.service";
import * as stockViews from "./stock.views";
import * as stockTransfers from "./stock.transfers";
import { listMovements } from "./stock.movements";
import { generateStockExport } from "./stock.reports";
import {
  createDeliverySchema,
  createUserMaterialTransferSchema,
  resolveUserMaterialTransferSchema,
  adjustTechnicianMaterialSchema,
  createUsageSchema,
  exportQuerySchema,
  movementsQuerySchema,
  listDeliveriesQuerySchema,
  listUsagesQuerySchema,
  updateUsageSchema,
} from "./stock.validators";

export const createTransfer = asyncHandler(async (req: Request, res: Response) => {
  const transfer = await stockTransfers.requestUserMaterialTransfer(
    req.user!,
    createUserMaterialTransferSchema.parse(req.body),
  );
  res.status(201).json({ transfer });
});

export const transferRecipients = asyncHandler(async (req: Request, res: Response) => {
  res.json({ users: await stockTransfers.listTransferRecipients(req.user!.id) });
});

export const myTransfers = asyncHandler(async (req: Request, res: Response) => {
  res.json({ transfers: await stockTransfers.listMyUserMaterialTransfers(req.user!.id) });
});

export const resolveTransfer = asyncHandler(async (req: Request, res: Response) => {
  const transfer = await stockTransfers.resolveUserMaterialTransfer(
    req.user!,
    String(req.params.transferId),
    resolveUserMaterialTransferSchema.parse(req.body),
  );
  res.json({ transfer });
});

export const createDelivery = asyncHandler(async (req: Request, res: Response) => {
  const deliveries = await stockService.createDelivery(req.user!, createDeliverySchema.parse(req.body));
  res.status(201).json({ deliveries });
});

export const listDeliveries = asyncHandler(async (req: Request, res: Response) => {
  res.json({ deliveries: await stockService.listDeliveries(listDeliveriesQuerySchema.parse(req.query)) });
});

export const mine = asyncHandler(async (req: Request, res: Response) => {
  // ?userId=: Administrador/Gerente ven el stock de un tecnico para cargar
  // material por el (ver createUsage forUserId).
  const userId = typeof req.query.userId === "string" ? req.query.userId : undefined;
  res.json(await stockService.getMyStock(req.user!, userId));
});

export const createUsage = asyncHandler(async (req: Request, res: Response) => {
  const usage = await stockService.createUsage(req.user!, createUsageSchema.parse(req.body));
  res.status(201).json({ usage });
});

export const listUsages = asyncHandler(async (req: Request, res: Response) => {
  res.json({ usages: await stockService.listUsages(req.user!, listUsagesQuerySchema.parse(req.query)) });
});

export const updateUsage = asyncHandler(async (req: Request, res: Response) => {
  const usage = await stockService.updateUsage(req.user!, req.params.usageId, updateUsageSchema.parse(req.body));
  res.json({ usage });
});

export const removeUsage = asyncHandler(async (req: Request, res: Response) => {
  await stockService.deleteUsage(req.params.usageId);
  res.status(204).send();
});

export const technicians = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ technicians: await stockViews.listTechnicians() });
});

export const technicianDetail = asyncHandler(async (req: Request, res: Response) => {
  res.json(await stockViews.getTechnicianDetail(req.params.userId));
});

export const adjustTechnicianMaterial = asyncHandler(async (req: Request, res: Response) => {
  const stock = await stockService.adjustTechnicianMaterial(
    req.params.userId,
    req.params.itemId,
    adjustTechnicianMaterialSchema.parse(req.body),
  );
  res.json({ stock });
});

export const projects = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ projects: await stockViews.listProjectsWithUsage() });
});

export const projectDetail = asyncHandler(async (req: Request, res: Response) => {
  res.json(await stockViews.getProjectUsageDetail(req.params.projectId));
});

export const exportReport = asyncHandler(async (req: Request, res: Response) => {
  const file = await generateStockExport(exportQuerySchema.parse(req.query));
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  res.send(file.buffer);
});

export const myPendingDeliveries = asyncHandler(async (req: Request, res: Response) => {
  res.json({ deliveries: await stockService.listMyPendingDeliveries(req.user!.id) });
});

export const resolveDeliveryBatch = asyncHandler(async (req: Request, res: Response) => {
  const { approved } = resolveUserMaterialTransferSchema.parse(req.body);
  res.json({ deliveries: await stockService.resolveDeliveryBatch(req.user!, req.params.batchId, approved) });
});

export const depositMaterialReturns = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ transfers: await stockTransfers.listPendingDepositMaterialReturns() });
});

// Historial de movimientos del inventario (entregas, pases, devoluciones, herramientas).
export const movements = asyncHandler(async (req: Request, res: Response) => {
  res.json({ movements: await listMovements(movementsQuerySchema.parse(req.query)) });
});

export const pendingDeliveries = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ deliveries: await stockService.listPendingDeliveries() });
});

export const cancelDeliveryBatch = asyncHandler(async (req: Request, res: Response) => {
  res.json({ deliveries: await stockService.cancelDeliveryBatch(req.params.batchId) });
});
