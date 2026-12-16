import { z } from "zod";
import { InvoiceStatus } from "@prisma/client";

export const listInvoicesQuerySchema = z.object({
  status: z.nativeEnum(InvoiceStatus).optional(),
  projectId: z.string().optional(),
  clientId: z.string().optional(),
  // Filtra por Invoice.createdAt (no hay un campo "uploadedAt" separado —
  // createdAt ya es la fecha de subida, ver schema.prisma).
  uploadedFrom: z.coerce.date().optional(),
  uploadedTo: z.coerce.date().optional(),
});

export const returnInvoiceSchema = z.object({
  comment: z.string().trim().min(1),
});

// Body de POST /api/invoices (multipart, junto al archivo) — projectId
// explicito porque esta ruta no esta anidada bajo /projects/:projectId
// como projectInvoicesRouter. Ver invoicesController.upload.
export const uploadInvoiceBodySchema = z.object({
  projectId: z.string().min(1),
});

// Comentario opcional de quien sube (multipart al subir/resubir, JSON al editar).
const noteField = z
  .string()
  .trim()
  .max(1000)
  .optional()
  .transform((value) => (value ? value : null));

export const invoiceNoteBodySchema = z.object({ note: noteField });

export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;
export type ReturnInvoiceInput = z.infer<typeof returnInvoiceSchema>;
