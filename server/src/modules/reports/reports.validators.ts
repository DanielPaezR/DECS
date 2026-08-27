import { z } from "zod";
import { ActivityStatus } from "@prisma/client";

export const performanceReportQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  projectId: z.string().optional(),
  userId: z.string().optional(),
});

export type PerformanceReportQuery = z.infer<typeof performanceReportQuerySchema>;

export const activitiesReportQuerySchema = z.object({
  // from/to filtran por scheduledDate (cuando esta programada la
  // actividad), no por completedAt — a diferencia del reporte de
  // performance, este reporte tambien incluye actividades no completadas
  // (filtrables por status), asi que completedAt dejaria afuera a la
  // mayoria por default.
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  workerId: z.string().optional(),
  projectId: z.string().optional(),
  status: z.nativeEnum(ActivityStatus).optional(),
});

export type ActivitiesReportQuery = z.infer<typeof activitiesReportQuerySchema>;

export const exportReportQuerySchema = z.object({
  type: z.enum(["project", "worker", "client"]),
  id: z.string().min(1),
  format: z.enum(["pdf", "xlsx"]),
});

export type ExportReportQuery = z.infer<typeof exportReportQuerySchema>;
