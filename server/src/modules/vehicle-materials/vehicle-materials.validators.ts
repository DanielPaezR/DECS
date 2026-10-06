import { z } from "zod";
import { MaterialTransferStatus } from "@prisma/client";

export const stockQuerySchema = z.object({
  vehicleId: z.string().min(1),
});

export const addStockSchema = z.object({
  vehicleId: z.string().min(1),
  itemId: z.string().min(1),
  quantity: z.number().int().positive(),
});

export const createTransferSchema = z.object({
  fromVehicleId: z.string().min(1),
  // Sin toVehicleId (o null) = vuelve al deposito (inventario) de la empresa.
  toVehicleId: z.string().min(1).nullable().optional(),
  itemId: z.string().min(1),
  quantity: z.number().int().positive(),
  note: z.string().trim().max(300).optional(),
});

export const resolveTransferSchema = z.object({
  approved: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

export const listTransfersQuerySchema = z.object({
  status: z.nativeEnum(MaterialTransferStatus).optional(),
});

export type AddStockInput = z.infer<typeof addStockSchema>;
export type CreateTransferInput = z.infer<typeof createTransferSchema>;
export type ResolveTransferInput = z.infer<typeof resolveTransferSchema>;
export type ListTransfersQuery = z.infer<typeof listTransfersQuerySchema>;
