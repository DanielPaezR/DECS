import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as vehicleMaterialsService from "./vehicle-materials.service";
import {
  addStockSchema,
  createTransferSchema,
  listTransfersQuerySchema,
  resolveTransferSchema,
  stockQuerySchema,
} from "./vehicle-materials.validators";

export const listStock = asyncHandler(async (req: Request, res: Response) => {
  const { vehicleId } = stockQuerySchema.parse(req.query);
  const stocks = await vehicleMaterialsService.listVehicleStock(req.user!, vehicleId);
  res.json({ stocks });
});

export const addStock = asyncHandler(async (req: Request, res: Response) => {
  const input = addStockSchema.parse(req.body);
  const stock = await vehicleMaterialsService.addVehicleStock(req.user!, input);
  res.status(201).json({ stock });
});

export const requestTransfer = asyncHandler(async (req: Request, res: Response) => {
  const input = createTransferSchema.parse(req.body);
  const transfer = await vehicleMaterialsService.requestTransfer(req.user!, input);
  res.status(201).json({ transfer });
});

export const listMyTransfers = asyncHandler(async (req: Request, res: Response) => {
  const transfers = await vehicleMaterialsService.listMyTransfers(req.user!.id);
  res.json({ transfers });
});

export const listAllTransfers = asyncHandler(async (req: Request, res: Response) => {
  const filters = listTransfersQuerySchema.parse(req.query);
  const transfers = await vehicleMaterialsService.listAllTransfers(filters);
  res.json({ transfers });
});

export const listDestinations = asyncHandler(async (req: Request, res: Response) => {
  const vehicles = await vehicleMaterialsService.listDestinations(req.user!.id);
  res.json({ vehicles });
});

export const resolveTransfer = asyncHandler(async (req: Request, res: Response) => {
  const input = resolveTransferSchema.parse(req.body);
  const transfer = await vehicleMaterialsService.resolveTransfer(req.user!, req.params.id, input);
  res.json({ transfer });
});
