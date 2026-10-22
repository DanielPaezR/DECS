import { z } from "zod";
import { MaterialUsageSource } from "@prisma/client";

const quantity = z.number().int().positive();

// Entrega del Deposito a un tecnico: varios materiales en un solo envio.
export const createDeliverySchema = z.object({
  toUserId: z.string().min(1),
  items: z.array(z.object({ itemId: z.string().min(1), quantity })).min(1).max(40),
  note: z.string().trim().max(300).optional(),
});

export const listDeliveriesQuerySchema = z.object({
  userId: z.string().min(1).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// Material usado en un proyecto (lo marca el trabajador desde la actividad).
export const createUsageSchema = z
  .object({
    projectId: z.string().min(1),
    activityId: z.string().min(1).optional(),
    itemId: z.string().min(1),
    quantity,
    source: z.nativeEnum(MaterialUsageSource),
    vehicleId: z.string().min(1).optional(),
    note: z.string().trim().max(300).optional(),
    // Registro guardado sin conexion: id unico para no duplicarlo al reenviar.
    clientEventId: z.string().uuid().optional(),
  })
  .refine((data) => data.source !== MaterialUsageSource.VEHICLE || Boolean(data.vehicleId), {
    message: "Indica la Ban de la que salió el material",
    path: ["vehicleId"],
  });

export const listUsagesQuerySchema = z.object({
  projectId: z.string().min(1).optional(),
  activityId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
});

export const updateUsageSchema = z
  .object({
    quantity: quantity.optional(),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .refine((data) => data.quantity !== undefined || data.note !== undefined, { message: "Nada que actualizar" });

export const exportQuerySchema = z.object({
  scope: z.enum(["general", "folder", "project", "technician", "deliveries"]),
  id: z.string().min(1).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  format: z.enum(["xlsx", "pdf"]).default("xlsx"),
});

export type CreateDeliveryInput = z.infer<typeof createDeliverySchema>;
export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;
export type CreateUsageInput = z.infer<typeof createUsageSchema>;
export type ListUsagesQuery = z.infer<typeof listUsagesQuerySchema>;
export type UpdateUsageInput = z.infer<typeof updateUsageSchema>;
export type ExportQuery = z.infer<typeof exportQuerySchema>;
