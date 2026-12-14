import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as workLogService from "./work-log.service";
import { updateWorkLogTimesSchema, workLogExportQuerySchema, workLogFiltersSchema } from "./work-log.validators";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const filters = workLogFiltersSchema.parse(req.query);
  const rows = await workLogService.listWorkLog(filters);
  res.json({ rows });
});

export const exportFile = asyncHandler(async (req: Request, res: Response) => {
  const { format, ...filters } = workLogExportQuerySchema.parse(req.query);
  const file = await workLogService.exportWorkLog(filters, format);
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  res.send(file.buffer);
});

export const updateTimes = asyncHandler(async (req: Request, res: Response) => {
  const { userId, startedAt, completedAt } = updateWorkLogTimesSchema.parse(req.body);
  const rows = await workLogService.updateWorkLogTimes(req.params.activityId, userId ?? null, startedAt, completedAt);
  res.json({ rows });
});
