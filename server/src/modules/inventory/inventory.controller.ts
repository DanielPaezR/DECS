import { Role } from "@prisma/client";
import { ApiError } from "../../utils/ApiError";
import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as inventoryService from "./inventory.service";
import * as purchasesService from "./inventory.purchases";
import { hasInventoryAccess } from "../../middleware/auth.middleware";
import {
  createInventoryItemSchema,
  createPurchaseBatchSchema,
  createPurchaseSchema,
  listPurchasesQuerySchema,
  folderBodySchema,
  listInventoryQuerySchema,
  moveItemsSchema,
  updateInventoryItemSchema,
} from "./inventory.validators";

function canSeePrice(req: Request): boolean {
  return Boolean(req.user && hasInventoryAccess(req.user));
}

export const list = asyncHandler(async (req: Request, res: Response) => {
  const filters = listInventoryQuerySchema.parse(req.query);
  const items = await inventoryService.listInventory(filters);
  res.json({ items: items.map((item) => inventoryService.stripPrice(item, canSeePrice(req))) });
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const input = createInventoryItemSchema.parse(req.body);
  const item = await inventoryService.createInventoryItem(input, req.file);
  res.status(201).json({ item });
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  const input = updateInventoryItemSchema.parse(req.body);
  const item = await inventoryService.updateInventoryItem(req.params.itemId, input, req.file);
  res.json({ item });
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  // ?everywhere=true: Administrador/Gerente lo borran aunque tenga stock en
  // tecnicos/Bans o historial en proyectos (ej. items duplicados).
  if (req.query.everywhere === "true") {
    if (req.user!.role !== Role.ADMINISTRADOR && req.user!.role !== Role.GERENTE) {
      throw ApiError.forbidden();
    }
    await inventoryService.deleteInventoryItemEverywhere(req.params.itemId);
  } else {
    await inventoryService.deleteInventoryItem(req.params.itemId);
  }
  res.status(204).send();
});

export const listFolders = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ folders: await inventoryService.listFolders() });
});

export const createFolder = asyncHandler(async (req: Request, res: Response) => {
  const folder = await inventoryService.createFolder(folderBodySchema.parse(req.body), req.file);
  res.status(201).json({ folder });
});

export const renameFolder = asyncHandler(async (req: Request, res: Response) => {
  const folder = await inventoryService.renameFolder(req.params.folderId, folderBodySchema.parse(req.body), req.file);
  res.json({ folder });
});

export const removeFolder = asyncHandler(async (req: Request, res: Response) => {
  await inventoryService.deleteFolder(req.params.folderId, { emptyIt: req.query.emptyIt === "true" });
  res.status(204).send();
});

export const moveItems = asyncHandler(async (req: Request, res: Response) => {
  res.json(await inventoryService.moveItems(moveItemsSchema.parse(req.body)));
});

export const createPurchase = asyncHandler(async (req: Request, res: Response) => {
  const input = createPurchaseSchema.parse(req.body);
  const result = await purchasesService.createPurchase(req.user!.id, req.params.itemId, input, req.file);
  res.status(201).json(result);
});

export const createPurchaseBatch = asyncHandler(async (req: Request, res: Response) => {
  const input = createPurchaseBatchSchema.parse(req.body);
  res.status(201).json(await purchasesService.createPurchaseBatch(req.user!.id, input, req.file));
});

export const listPurchases = asyncHandler(async (req: Request, res: Response) => {
  res.json({ purchases: await purchasesService.listPurchases(listPurchasesQuerySchema.parse(req.query)) });
});

export const removePurchase = asyncHandler(async (req: Request, res: Response) => {
  await purchasesService.deletePurchase(req.params.purchaseId);
  res.status(204).send();
});
