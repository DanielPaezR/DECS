import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as alertsService from "./alerts.service";

export const counts = asyncHandler(async (req: Request, res: Response) => {
  res.json({ counts: await alertsService.getAlertCounts(req.user!) });
});
