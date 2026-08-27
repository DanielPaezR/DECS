import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as usersService from "./users.service";
import { locationHistoryQuerySchema } from "./users.validators";

export const locations = asyncHandler(async (_req: Request, res: Response) => {
  const workers = await usersService.listWorkerLocations();
  res.json({
    note: "Última ubicación conocida reportada por cada trabajador — no es rastreo en tiempo real.",
    workers,
  });
});

export const locationHistory = asyncHandler(async (req: Request, res: Response) => {
  const { from, to } = locationHistoryQuerySchema.parse(req.query);
  const history = await usersService.getLocationHistory(req.params.userId, { from, to });
  res.json({ history });
});
