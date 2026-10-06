import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as advancesService from "./advances.service";
import { createAdvanceSchema, listAdvancesQuerySchema, resolveAdvanceSchema } from "./advances.validators";

export const create = asyncHandler(async (req: Request, res: Response) => {
  const input = createAdvanceSchema.parse(req.body);
  const request = await advancesService.createAdvanceRequest(req.user!, input);
  res.status(201).json({ request });
});

export const mine = asyncHandler(async (req: Request, res: Response) => {
  res.json(await advancesService.getMyAdvances(req.user!.id));
});

export const list = asyncHandler(async (req: Request, res: Response) => {
  const filters = listAdvancesQuerySchema.parse(req.query);
  const requests = await advancesService.listAdvanceRequests(filters);
  res.json({ requests });
});

export const resolve = asyncHandler(async (req: Request, res: Response) => {
  const input = resolveAdvanceSchema.parse(req.body);
  const request = await advancesService.resolveAdvanceRequest(req.user!, req.params.id, input);
  res.json({ request });
});
