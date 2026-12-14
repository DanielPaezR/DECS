import { z } from "zod";

const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const workLogFiltersSchema = z.object({
  /** Dias de Aruba (YYYY-MM-DD), inclusive. */
  from: dayKey.optional(),
  to: dayKey.optional(),
  projectId: z.string().optional(),
  workerId: z.string().optional(),
  clientId: z.string().optional(),
  q: z.string().optional(),
});

export type WorkLogFilters = z.infer<typeof workLogFiltersSchema>;

export const workLogExportQuerySchema = workLogFiltersSchema.extend({
  format: z.enum(["pdf", "xlsx"]),
});

export const updateWorkLogTimesSchema = z.object({
  /** Tecnico cuya hora se corrige (sin el, la actividad sin asignados). */
  userId: z.string().nullish(),
  startedAt: z.coerce.date().nullable(),
  completedAt: z.coerce.date().nullable(),
});
