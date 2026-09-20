import { z } from "zod";
import { InventoryItemType } from "@prisma/client";

export const listInventoryQuerySchema = z.object({
  type: z.nativeEnum(InventoryItemType).optional(),
});

// multipart/form-data (va con imageUpload.single("photo") en la ruta, foto
// opcional) — los campos que no son archivo llegan como string en
// req.body, por eso coerce en vez de z.number() como el resto de los
// schemas JSON puros. lowStockThreshold ademas acepta "" (el <input
// type=number> vacio) como sinonimo de null -- limpiar el umbral, no un 0.
// z.literal("") va PRIMERO: z.union prueba las opciones en orden y
// Number("") es 0 (no NaN), asi que coerce.number() de por si "acepta" un
// string vacio como 0 antes de llegar al literal -- probando la cadena
// vacia primero evita que un umbral vacio termine guardandose como 0.
const lowStockThresholdField = z
  .union([z.literal(""), z.coerce.number().int().min(0)])
  .nullable()
  .optional()
  .transform((value) => (value === "" ? null : value));

export const createInventoryItemSchema = z.object({
  name: z.string().trim().min(1),
  type: z.nativeEnum(InventoryItemType),
  unit: z.string().trim().min(1),
  stockQuantity: z.coerce.number().int().min(0).optional(),
  lowStockThreshold: lowStockThresholdField,
  notes: z.string().trim().optional(),
});

export const updateInventoryItemSchema = createInventoryItemSchema.partial();

export type ListInventoryQuery = z.infer<typeof listInventoryQuerySchema>;
export type CreateInventoryItemInput = z.infer<typeof createInventoryItemSchema>;
export type UpdateInventoryItemInput = z.infer<typeof updateInventoryItemSchema>;
