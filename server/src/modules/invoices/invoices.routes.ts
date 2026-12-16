import { Router } from "express";
import { Feature, Role } from "@prisma/client";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import { requireFeature } from "../../middleware/requireFeature.middleware";
import { invoiceUpload } from "../../config/storage";
import * as invoicesController from "./invoices.controller";

const MANAGERS = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];
// Restriccion de dinero: Supervisor conserva solo lectura (ver historial),
// nunca sube ni resube una factura — eso queda exclusivo de
// Administrador/Gerente (igual que aprobar/devolver, que ya era asi).
const ADMIN_ROLES = [Role.ADMINISTRADOR, Role.GERENTE];

/** Se monta anidado en /api/projects/:projectId/invoices — ya hereda el
 * "portón" de Feature.PROYECTOS del router padre, este es el propio de
 * facturas (alguien puede tener PROYECTOS si pero FACTURAS no). */
export const projectInvoicesRouter = Router({ mergeParams: true });

projectInvoicesRouter.use(authenticate, requireFeature(Feature.FACTURAS));
projectInvoicesRouter.get("/", authorize(...MANAGERS), invoicesController.listForProject);
// La gestion centralizada vive ahora en POST /invoices (ver invoicesRouter
// mas abajo) — el cliente ya no usa este endpoint anidado, se conserva
// funcionando por compatibilidad (no se sabe de otros consumidores, pero
// tampoco cuesta nada mantenerlo).
projectInvoicesRouter.post(
  "/",
  authorize(...ADMIN_ROLES),
  invoiceUpload.single("file"),
  invoicesController.upload,
);

/** Se monta en /api/invoices */
export const invoicesRouter = Router();

invoicesRouter.use(authenticate, requireFeature(Feature.FACTURAS));

// Listado centralizado: tambien Supervisor, de solo lectura (mismo criterio
// que ya tenia el listado anidado por proyecto) — filtrar/ver el estado y
// el PDF, sin subir/aprobar/devolver/resubir (esas rutas siguen exclusivas
// de Administrador/Gerente mas abajo).
invoicesRouter.get("/", authorize(...MANAGERS), invoicesController.listAll);
// Gestion centralizada (subir factura eligiendo el proyecto por dropdown en
// vez de desde el detalle del proyecto) — mismo controller.upload que el
// endpoint anidado, ver el comentario ahi.
invoicesRouter.post(
  "/",
  authorize(...ADMIN_ROLES),
  invoiceUpload.single("file"),
  invoicesController.upload,
);
invoicesRouter.patch("/:invoiceId/approve", authorize(...ADMIN_ROLES), invoicesController.approve);
invoicesRouter.patch("/:invoiceId/return", authorize(...ADMIN_ROLES), invoicesController.returnInvoice);
invoicesRouter.patch("/:invoiceId/note", authorize(...ADMIN_ROLES), invoicesController.updateNote);

// Resubir la correccion: exclusivo de Administrador/Gerente — Supervisor ya
// no gestiona dinero (ver restriccion arriba).
invoicesRouter.patch(
  "/:invoiceId/resubmit",
  authorize(...ADMIN_ROLES),
  invoiceUpload.single("file"),
  invoicesController.resubmit,
);
