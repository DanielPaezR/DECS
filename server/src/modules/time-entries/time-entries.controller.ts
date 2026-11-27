import type { Request, Response } from "express";
import { Role } from "@prisma/client";
import { asyncHandler } from "../../utils/asyncHandler";
import { arubaStartOfMonthUtc, arubaStartOfWeekUtc } from "../../utils/geo";
import { generateHoursExport } from "./time-entries.export";
import * as timeEntriesService from "./time-entries.service";
import {
  autoCheckSchema,
  createManualTimeEntrySchema,
  createTimeEntrySchema,
  exportHoursQuerySchema,
  listMyTimeEntriesQuerySchema,
  listTimeEntriesQuerySchema,
  summaryMineQuerySchema,
  summaryQuerySchema,
  updateTimeEntrySchema,
} from "./time-entries.validators";

export const create = asyncHandler(async (req: Request, res: Response) => {
  const input = createTimeEntrySchema.parse(req.body);
  const timeEntry = await timeEntriesService.createTimeEntry(req.user!, input, req.file);
  res.status(201).json({ timeEntry });
});

export const autoCheck = asyncHandler(async (req: Request, res: Response) => {
  const input = autoCheckSchema.parse(req.body);
  const result = await timeEntriesService.autoCheck(req.user!, input);
  res.json(result);
});

export const listMine = asyncHandler(async (req: Request, res: Response) => {
  const filters = listMyTimeEntriesQuerySchema.parse(req.query);
  const timeEntries = await timeEntriesService.listMine(req.user!.id, filters);
  res.json({ timeEntries });
});

export const list = asyncHandler(async (req: Request, res: Response) => {
  const filters = listTimeEntriesQuerySchema.parse(req.query);
  const timeEntries = await timeEntriesService.listForManagers(filters);
  res.json({ timeEntries });
});

// Todos los roles que pueden marcar horario (ver canPunchTimeClock en el
// cliente, mismo criterio: todos menos Gerente) -- "Mapa del equipo" (el
// unico consumidor de este endpoint) necesita ver a todos, no solo a
// Trabajador de Campo como el default de getSummary.
const PUNCHING_ROLES = timeEntriesService.PUNCHING_ROLES;

export const summary = asyncHandler(async (req: Request, res: Response) => {
  const filters = summaryQuerySchema.parse(req.query);
  const summary = await timeEntriesService.getSummary({ ...filters, roles: PUNCHING_ROLES });
  res.json({ summary });
});

export const summaryMine = asyncHandler(async (req: Request, res: Response) => {
  const { period, ...filters } = summaryMineQuerySchema.parse(req.query);
  // "period" pisa date/from/to si vienen los dos -- es un atajo, no se
  // combinan. "today" no necesita nada especial: getSummary ya usa el dia de
  // hoy en Aruba como default cuando no se le manda ninguno de los tres.
  const periodFrom = period === "week" ? arubaStartOfWeekUtc() : period === "month" ? arubaStartOfMonthUtc() : undefined;
  const summary = await timeEntriesService.getSummary({
    ...filters,
    ...(periodFrom ? { from: periodFrom, to: undefined, date: undefined } : {}),
    userId: req.user!.id,
  });
  res.json({ summary });
});

export const todayMine = asyncHandler(async (req: Request, res: Response) => {
  const status = await timeEntriesService.getTodayStatus(req.user!);
  res.json(status);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  const input = updateTimeEntrySchema.parse(req.body);
  const timeEntry = await timeEntriesService.updateTimeEntry(req.user!, req.params.timeEntryId, input);
  res.json({ timeEntry });
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  await timeEntriesService.deleteTimeEntry(req.params.timeEntryId);
  res.status(204).send();
});

export const createManual = asyncHandler(async (req: Request, res: Response) => {
  const input = createManualTimeEntrySchema.parse(req.body);
  const timeEntry = await timeEntriesService.createManualTimeEntry(req.user!, input);
  res.status(201).json({ timeEntry });
});

export const exportHours = asyncHandler(async (req: Request, res: Response) => {
  const query = exportHoursQuerySchema.parse(req.query);
  const file = await generateHoursExport(query);
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  res.send(file.buffer);
});
