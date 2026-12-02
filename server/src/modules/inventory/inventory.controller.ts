import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as inventoryService from "./inventory.service";
import { isInventoryRole } from "../../middleware/auth.middleware";
import {
  createInventoryItemSchema,
  folderBodySchema,
  listInventoryQuerySchema,
  moveItemsSchema,
  updateInventoryItemSchema,
} from "./inventory.validators";

function canSeePrice(req: Request): boolean {
  return Boolean(req.user && isInventoryRole(req.user.role));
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
  await inventoryService.deleteInventoryItem(req.params.itemId);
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
