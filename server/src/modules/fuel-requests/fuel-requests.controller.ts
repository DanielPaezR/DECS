import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as fuelRequestsService from "./fuel-requests.service";
import {
  createFuelRequestSchema,
  listFuelRequestsQuerySchema,
  resolveFuelRequestSchema,
} from "./fuel-requests.validators";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const filters = listFuelRequestsQuerySchema.parse(req.query);
  const requests = await fuelRequestsService.listFuelRequests(filters);
  res.json({ requests });
});

export const listMine = asyncHandler(async (req: Request, res: Response) => {
  const filters = listFuelRequestsQuerySchema.parse(req.query);
  const requests = await fuelRequestsService.listMyFuelRequests(req.user!.id, filters);
  res.json({ requests });
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const input = createFuelRequestSchema.parse(req.body);
  const request = await fuelRequestsService.createFuelRequest(req.user!, input);
  res.status(201).json({ request });
});

export const resolve = asyncHandler(async (req: Request, res: Response) => {
  const input = resolveFuelRequestSchema.parse(req.body);
  const request = await fuelRequestsService.resolveFuelRequest(req.user!, req.params.requestId, input, req.file);
  res.json({ request });
});
