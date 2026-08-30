import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import * as reportsService from "./reports.service";
import * as reportsExportService from "./reports.export.service";
import {
  activitiesReportQuerySchema,
  exportReportQuerySchema,
  performanceReportQuerySchema,
} from "./reports.validators";

export const getPerformance = asyncHandler(async (req: Request, res: Response) => {
  const query = performanceReportQuerySchema.parse(req.query);
  const report = await reportsService.getPerformanceReport(query);
  res.json(report);
});

export const getActivities = asyncHandler(async (req: Request, res: Response) => {
  const query = activitiesReportQuerySchema.parse(req.query);
  const activities = await reportsService.getActivitiesReport(query);
  res.json({ activities });
});

export const exportReport = asyncHandler(async (req: Request, res: Response) => {
  const query = exportReportQuerySchema.parse(req.query);
  const file = await reportsExportService.generateReportExport(req.user!, query);
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  res.send(file.buffer);
});

// Excel con los mismos filtros que GET /activities, no el pipeline
// generico de arriba (ese es por id de una sola entidad — proyecto,
// trabajador o cliente — no por un conjunto filtrado).
export const exportActivities = asyncHandler(async (req: Request, res: Response) => {
  const query = activitiesReportQuerySchema.parse(req.query);
  const file = await reportsExportService.generateActivitiesReportExport(query);
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  res.send(file.buffer);
});
