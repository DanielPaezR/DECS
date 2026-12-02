import { z } from "zod";
import { PunchType } from "@prisma/client";

// z.coerce.number() (no z.number()) a proposito: ENTRADA viaja como
// multipart/form-data (ver time-entries.routes.ts, necesita imageUpload
// para la foto), donde todos los campos que no son el archivo llegan como
// string aunque el cliente mande un numero -- coerce los acepta en los dos
// formatos (JSON con numero real, o multipart con el mismo valor como texto),
// asi que el resto de los tipos de marcacion (que siguen mandando JSON plano)
// no se ven afectados.
export const createTimeEntrySchema = z.object({
  type: z.nativeEnum(PunchType),
  activityId: z.string().optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  // Marcacion guardada sin conexion: id unico + hora real en que se hizo.
  clientEventId: z.string().uuid().optional(),
  occurredAt: z.coerce.date().optional(),
});

export const autoCheckSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  // Accion del trabajador que disparo el envio (se guarda siempre en la ruta).
  // Sin source = chequeo periodico con la app abierta.
  source: z.enum(["ACTIVIDAD", "EVIDENCIA", "MATERIAL", "INVENTARIO"]).optional(),
  label: z.string().trim().max(200).optional(),
  // Hora real (si se guardo sin señal y se envio despues).
  occurredAt: z.coerce.date().optional(),
});

export const listMyTimeEntriesQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const listTimeEntriesQuerySchema = z.object({
  userId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const summaryQuerySchema = z.object({
  userId: z.string().optional(),
  // Dia unico ("horas de hoy por trabajador"). Si no se manda ni "date" ni
  // "from"/"to", el servicio usa el dia de hoy en Aruba por default.
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato de fecha invalido, usa YYYY-MM-DD").optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

// Igual que summaryQuerySchema pero sin "userId" (el trabajador consulta su
// propio resumen, no puede pedir el de otro), mas "period": atajo para que
// la pantalla de Horas pida "esta semana"/"este mes" sin tener que calcular
// los limites del dia calendario de Aruba del lado del cliente (el servidor
// ya tiene arubaStartOfWeekUtc/arubaStartOfMonthUtc, ver
// time-entries.controller.ts::summaryMine). "date"/"from"/"to" siguen
// disponibles para quien los necesite explicitos; "period" es solo azucar.
export const summaryMineQuerySchema = summaryQuerySchema.omit({ userId: true }).extend({
  period: z.enum(["today", "week", "month"]).optional(),
});

export const updateTimeEntrySchema = z.object({
  timestamp: z.coerce.date(),
  editReason: z.string().min(1).optional(),
});

// Marcacion cargada por Administrador/Gerente a nombre de un trabajador (se
// le olvido marcar, se quedo sin bateria...): el motivo es obligatorio.
export const createManualTimeEntrySchema = z.object({
  userId: z.string().min(1),
  type: z.nativeEnum(PunchType),
  timestamp: z.coerce.date(),
  reason: z.string().trim().min(1),
});

const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato de fecha invalido, usa YYYY-MM-DD");

export const exportHoursQuerySchema = z
  .object({ from: dateKeySchema, to: dateKeySchema, userId: z.string().min(1).optional() })
  .refine((data) => data.to >= data.from, {
    message: "El periodo no puede terminar antes de que empiece",
    path: ["to"],
  });

export type CreateManualTimeEntryInput = z.infer<typeof createManualTimeEntrySchema>;
export type ExportHoursQuery = z.infer<typeof exportHoursQuerySchema>;
export type CreateTimeEntryInput = z.infer<typeof createTimeEntrySchema>;
export type AutoCheckInput = z.infer<typeof autoCheckSchema>;
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;
export type SummaryMineQuery = z.infer<typeof summaryMineQuerySchema>;
export type UpdateTimeEntryInput = z.infer<typeof updateTimeEntrySchema>;
