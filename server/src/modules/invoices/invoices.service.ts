import { InvoiceStatus, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import {
  buildSignedDeliveryUrl,
  deleteInvoiceFile,
  SIGNED_URL_DURATION_SECONDS,
  uploadInvoiceFile,
} from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";

type AuthUser = { id: string; role: Role };

// Restriccion de dinero: solo Administrador/Gerente (Supervisor conserva
// solo lectura, mismo criterio que ya aplicaba invoices.routes.ts). Antes de
// este chequeo, invoices.service.ts era el UNICO modulo de subida de
// archivos sin ninguna verificacion de rol propia (evidencias/documentos/
// vehiculos si la tienen) -- el authorize(...ADMIN_ROLES) de la ruta era el
// unico punto de enforcement, sin nada que lo respalde si algun dia se rompe
// o se borra por error.
const ADMIN_ROLES: Role[] = [Role.ADMINISTRADOR, Role.GERENTE];

function ensureCanManageInvoices(actor: AuthUser) {
  if (!ADMIN_ROLES.includes(actor.role)) {
    throw ApiError.forbidden();
  }
}

const invoiceInclude = {
  uploadedBy: { select: { id: true, name: true } },
  reviewedBy: { select: { id: true, name: true } },
} as const;

async function ensureProjectExists(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) {
    throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
  }
}

async function getInvoiceOrThrow(invoiceId: string) {
  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) {
    throw ApiError.notFound(ErrorCode.INVOICE_NOT_FOUND, "Factura no encontrada");
  }
  return invoice;
}

/**
 * Reemplaza fileUrl por una URL firmada fresca antes de devolver la factura
 * en cualquier response — igual criterio que withSignedUrl en
 * evidences.service.ts, pero sin fallback: toda factura tiene filePublicId
 * (campo no nullable, a diferencia de Evidence.imagePublicId), asi que
 * siempre se sube como access_mode: authenticated.
 */
function withSignedUrl<T extends { fileUrl: string; filePublicId: string }>(invoice: T): T {
  return {
    ...invoice,
    fileUrl: buildSignedDeliveryUrl(invoice.filePublicId, "raw", SIGNED_URL_DURATION_SECONDS.invoice, "pdf"),
  };
}

export async function listForProject(projectId: string) {
  await ensureProjectExists(projectId);

  const invoices = await prisma.invoice.findMany({
    where: { projectId },
    include: invoiceInclude,
    orderBy: { createdAt: "desc" },
  });

  return invoices.map(withSignedUrl);
}

/** Listado centralizado: todas las facturas de todos los proyectos,
 * filtrables por status/proyecto/cliente/rango de fecha de subida — todos
 * combinables entre si (ver InvoicesQueuePage en el cliente). Administrador/
 * Gerente/Supervisor pueden verlo (autorizacion a nivel de ruta); solo
 * Administrador/Gerente pueden subir/aprobar/devolver/resubir. */
export async function listAll(filters: {
  status?: InvoiceStatus;
  projectId?: string;
  clientId?: string;
  uploadedFrom?: Date;
  uploadedTo?: Date;
}) {
  const invoices = await prisma.invoice.findMany({
    where: {
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(filters.clientId ? { project: { clientId: filters.clientId } } : {}),
      ...(filters.uploadedFrom || filters.uploadedTo
        ? {
            createdAt: {
              ...(filters.uploadedFrom ? { gte: filters.uploadedFrom } : {}),
              ...(filters.uploadedTo ? { lte: filters.uploadedTo } : {}),
            },
          }
        : {}),
    },
    include: {
      ...invoiceInclude,
      project: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  return invoices.map(withSignedUrl);
}

export async function uploadInvoice(actor: AuthUser, projectId: string, file: Express.Multer.File) {
  ensureCanManageInvoices(actor);
  await ensureProjectExists(projectId);

  const uploaded = await uploadInvoiceFile(file.buffer);

  const invoice = await prisma.invoice.create({
    data: {
      projectId,
      uploadedById: actor.id,
      fileUrl: uploaded.url,
      filePublicId: uploaded.publicId,
    },
    include: invoiceInclude,
  });

  return withSignedUrl(invoice);
}

export async function approveInvoice(actor: AuthUser, invoiceId: string) {
  ensureCanManageInvoices(actor);
  const invoice = await getInvoiceOrThrow(invoiceId);

  if (invoice.status !== InvoiceStatus.PENDIENTE_REVISION) {
    throw ApiError.forbidden(
      ErrorCode.INVALID_INVOICE_TRANSITION,
      "Solo se puede aprobar una factura pendiente de revisión",
    );
  }

  const updated = await prisma.invoice.update({
    where: { id: invoiceId },
    data: {
      status: InvoiceStatus.APROBADA,
      reviewComment: null,
      reviewedById: actor.id,
      reviewedAt: new Date(),
    },
    include: invoiceInclude,
  });

  return withSignedUrl(updated);
}

export async function returnInvoice(actor: AuthUser, invoiceId: string, comment: string) {
  ensureCanManageInvoices(actor);
  const invoice = await getInvoiceOrThrow(invoiceId);

  if (invoice.status !== InvoiceStatus.PENDIENTE_REVISION) {
    throw ApiError.forbidden(
      ErrorCode.INVALID_INVOICE_TRANSITION,
      "Solo se puede devolver una factura pendiente de revisión",
    );
  }

  const updated = await prisma.invoice.update({
    where: { id: invoiceId },
    data: {
      status: InvoiceStatus.DEVUELTA,
      reviewComment: comment,
      reviewedById: actor.id,
      reviewedAt: new Date(),
    },
    include: invoiceInclude,
  });

  return withSignedUrl(updated);
}

/** Supervisor resube el PDF corregido de una factura DEVUELTA: reemplaza el
 * archivo (borra el anterior de Cloudinary, best-effort) y reinicia el ciclo
 * de revision — vuelve a PENDIENTE_REVISION, limpia el comentario anterior. */
export async function resubmitInvoice(actor: AuthUser, invoiceId: string, file: Express.Multer.File) {
  ensureCanManageInvoices(actor);
  const invoice = await getInvoiceOrThrow(invoiceId);

  if (invoice.status !== InvoiceStatus.DEVUELTA) {
    throw ApiError.forbidden(
      ErrorCode.INVALID_INVOICE_TRANSITION,
      "Solo se puede resubir una factura devuelta",
    );
  }

  const uploaded = await uploadInvoiceFile(file.buffer);

  const updated = await prisma.invoice.update({
    where: { id: invoiceId },
    data: {
      fileUrl: uploaded.url,
      filePublicId: uploaded.publicId,
      status: InvoiceStatus.PENDIENTE_REVISION,
      reviewComment: null,
      reviewedById: null,
      reviewedAt: null,
    },
    include: invoiceInclude,
  });

  try {
    await deleteInvoiceFile(invoice.filePublicId);
  } catch (error) {
    console.error(`No se pudo borrar la factura anterior de Cloudinary (public_id ${invoice.filePublicId}):`, error);
  }

  return withSignedUrl(updated);
}
