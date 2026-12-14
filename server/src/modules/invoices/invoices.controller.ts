import type { Request, Response } from "express";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { asyncHandler } from "../../utils/asyncHandler";
import * as invoicesService from "./invoices.service";
import {
  invoiceNoteBodySchema,
  listInvoicesQuerySchema,
  returnInvoiceSchema,
  uploadInvoiceBodySchema,
} from "./invoices.validators";

export const listForProject = asyncHandler(async (req: Request, res: Response) => {
  const invoices = await invoicesService.listForProject(req.params.projectId);
  res.json({ invoices });
});

export const listAll = asyncHandler(async (req: Request, res: Response) => {
  const filters = listInvoicesQuerySchema.parse(req.query);
  const invoices = await invoicesService.listAll(filters);
  res.json({ invoices });
});

// Sirve tanto a POST /projects/:projectId/invoices (projectId en la URL,
// anidado) como a POST /invoices (projectId explicito en el body, junto al
// archivo) — misma logica de subida, solo cambia de donde sale el
// projectId. Ver invoicesRouter/projectInvoicesRouter.
export const upload = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    throw ApiError.badRequest(ErrorCode.FILE_REQUIRED, "Falta el archivo (campo 'file')");
  }
  const projectId = req.params.projectId ?? uploadInvoiceBodySchema.parse(req.body).projectId;
  const { note } = invoiceNoteBodySchema.parse(req.body);
  const invoice = await invoicesService.uploadInvoice(req.user!, projectId, req.file, note);
  res.status(201).json({ invoice });
});

export const approve = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoicesService.approveInvoice(req.user!, req.params.invoiceId);
  res.json({ invoice });
});

export const returnInvoice = asyncHandler(async (req: Request, res: Response) => {
  const { comment } = returnInvoiceSchema.parse(req.body);
  const invoice = await invoicesService.returnInvoice(req.user!, req.params.invoiceId, comment);
  res.json({ invoice });
});

export const resubmit = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    throw ApiError.badRequest(ErrorCode.FILE_REQUIRED, "Falta el archivo (campo 'file')");
  }
  const { note } = invoiceNoteBodySchema.parse(req.body);
  const invoice = await invoicesService.resubmitInvoice(req.user!, req.params.invoiceId, req.file, note);
  res.json({ invoice });
});

export const updateNote = asyncHandler(async (req: Request, res: Response) => {
  const { note } = invoiceNoteBodySchema.parse(req.body);
  const invoice = await invoicesService.updateInvoiceNote(req.user!, req.params.invoiceId, note);
  res.json({ invoice });
});
