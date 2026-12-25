import { MOVEMENT_STATUSES, MOVEMENT_TYPES } from "./stock.movements";
import { z } from "zod";
import { MaterialUsageSource } from "@prisma/client";

const quantity = z.number().int().positive();

// Entrega del Deposito a un tecnico: varios materiales en un solo envio.
// Puede ir a un tecnico, directo a un proyecto (gasto) o a las dos cosas.
export const createDeliverySchema = z
  .object({
    toUserId: z.string().min(1).optional(),
    items: z.array(z.object({ itemId: z.string().min(1), quantity })).min(1).max(40),
    projectId: z.string().min(1).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((data) => Boolean(data.toUserId) || Boolean(data.projectId), {
    message: "Indica a quién o para qué proyecto es la entrega",
    path: ["toUserId"],
  });

export const listDeliveriesQuerySchema = z.object({
  userId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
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
    // Administrador/Gerente cargandolo por un tecnico: sale del stock de ese tecnico.
    forUserId: z.string().min(1).optional(),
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

// Correccion de lo que tiene a su nombre un tecnico (0 = ya no lo tiene).
export const adjustTechnicianMaterialSchema = z.object({
  quantity: z.number().int().min(0),
  // Solo aplica al bajar la cantidad: lo que sobra vuelve a contar en el Deposito.
  returnToDeposit: z.boolean().optional(),
});

// Pase de material entre tecnicos (de lo que tiene a su nombre).
// A otro tecnico (toUserId) o devolucion al Deposito (toDeposit).
export const createUserMaterialTransferSchema = z
  .object({
    toUserId: z.string().min(1).optional(),
    toDeposit: z.boolean().optional(),
    itemId: z.string().min(1),
    quantity,
    note: z.string().trim().max(300).optional(),
  })
  .refine((data) => Boolean(data.toUserId) !== Boolean(data.toDeposit), {
    message: "Indica a qué técnico pasarlo, o que es una devolución al Depósito",
    path: ["toUserId"],
  });

export const resolveUserMaterialTransferSchema = z.object({
  approved: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

export const exportQuerySchema = z.object({
  scope: z.enum(["general", "folder", "project", "technician", "deliveries", "movements"]),
  id: z.string().min(1).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  format: z.enum(["xlsx", "pdf"]).default("xlsx"),
  // Filtros extra del historial de movimientos (scope "movements").
  type: z.enum(MOVEMENT_TYPES).optional(),
  status: z.enum(MOVEMENT_STATUSES).optional(),
  userId: z.string().min(1).optional(),
  q: z.string().optional(),
});

export const movementsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  status: z.enum(MOVEMENT_STATUSES).optional(),
  userId: z.string().min(1).optional(),
  q: z.string().optional(),
});

export type CreateDeliveryInput = z.infer<typeof createDeliverySchema>;
export type CreateUserMaterialTransferInput = z.infer<typeof createUserMaterialTransferSchema>;
export type ResolveUserMaterialTransferInput = z.infer<typeof resolveUserMaterialTransferSchema>;
export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;
export type CreateUsageInput = z.infer<typeof createUsageSchema>;
export type ListUsagesQuery = z.infer<typeof listUsagesQuerySchema>;
export type UpdateUsageInput = z.infer<typeof updateUsageSchema>;
export type AdjustTechnicianMaterialInput = z.infer<typeof adjustTechnicianMaterialSchema>;
export type ExportQuery = z.infer<typeof exportQuerySchema>;
