import { z } from "zod";
import { InventoryItemType } from "@prisma/client";

export const listInventoryQuerySchema = z.object({
  type: z.nativeEnum(InventoryItemType).optional(),
  folderId: z.string().min(1).optional(),
});

// Precio: igual que lowStockThreshold, "" (input vacio) limpia el valor.
const priceField = z
  .union([z.literal(""), z.coerce.number().min(0).max(99999999)])
  .nullable()
  .optional()
  .transform((value) => (value === "" ? null : value));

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
  price: priceField,
  folderId: z.string().trim().min(1).optional(),
});

export const updateInventoryItemSchema = createInventoryItemSchema.partial();

export type ListInventoryQuery = z.infer<typeof listInventoryQuerySchema>;
export type CreateInventoryItemInput = z.infer<typeof createInventoryItemSchema>;
export type UpdateInventoryItemInput = z.infer<typeof updateInventoryItemSchema>;

// multipart (la foto es opcional): los campos llegan como texto.
export const folderBodySchema = z.object({
  name: z.string().trim().min(1).max(60),
  // Emoji de la carpeta; "" lo borra.
  emoji: z.string().trim().max(16).optional(),
  // "true" = quitar la foto actual.
  removePhoto: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => value === true || value === "true"),
});

export const moveItemsSchema = z.object({
  itemIds: z.array(z.string().min(1)).min(1).max(200),
  folderId: z.string().min(1),
});

export type FolderBodyInput = z.infer<typeof folderBodySchema>;
export type MoveItemsInput = z.infer<typeof moveItemsSchema>;

// Compra de un item existente (multipart: la foto de la factura es opcional).
export const createPurchaseSchema = z.object({
  quantity: z.coerce.number().int().min(1).max(1_000_000),
  unitPrice: priceField,
  supplier: z.string().trim().max(120).optional().transform((value) => value || undefined),
  note: z.string().trim().max(500).optional().transform((value) => value || undefined),
});

// Varias compras de una vez (una factura): "lines" llega como JSON en el multipart.
const purchaseLineSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(1_000_000),
  unitPrice: priceField,
});

export const createPurchaseBatchSchema = z.object({
  lines: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    },
    z.array(purchaseLineSchema).min(1).max(100),
  ),
  supplier: z.string().trim().max(120).optional().transform((value) => value || undefined),
  note: z.string().trim().max(500).optional().transform((value) => value || undefined),
});

export const listPurchasesQuerySchema = z.object({
  itemId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;
export type CreatePurchaseBatchInput = z.infer<typeof createPurchaseBatchSchema>;
export type ListPurchasesQuery = z.infer<typeof listPurchasesQuerySchema>;
