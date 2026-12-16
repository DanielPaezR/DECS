import { Router } from "express";
import { Feature } from "@prisma/client";
import { authenticate, authorize, INVENTORY_ROLES } from "../../middleware/auth.middleware";
import { requireFeature } from "../../middleware/requireFeature.middleware";
import * as stockController from "./stock.controller";

export const stockRouter = Router();

// requireFeature no bloquea nunca a TRABAJADOR_CAMPO, asi que su parte
// (stock propio, marcar material usado) funciona igual sin importar la Feature.
stockRouter.use(authenticate, requireFeature(Feature.INVENTARIO));

// ---- Del trabajador ----
stockRouter.get("/mine", stockController.mine);
stockRouter.post("/usages", stockController.createUsage);
// El service filtra: un trabajador solo ve lo que el mismo marco.
stockRouter.get("/usages", stockController.listUsages);
// Pase de material entre tecnicos (el service valida quien envia y quien recibe).
stockRouter.post("/transfers", stockController.createTransfer);
stockRouter.get("/transfers/mine", stockController.myTransfers);
stockRouter.get("/transfers/recipients", stockController.transferRecipients);
stockRouter.patch("/transfers/:transferId/resolve", stockController.resolveTransfer);
// Envios del Deposito que el tecnico tiene que aceptar.
stockRouter.get("/deliveries/mine", stockController.myPendingDeliveries);
stockRouter.patch("/deliveries/batches/:batchId/resolve", stockController.resolveDeliveryBatch);

// ---- Gestion de inventario (Mercaderista/Admin/Gerente) ----
stockRouter.post("/deliveries", authorize(...INVENTORY_ROLES), stockController.createDelivery);
stockRouter.get("/deliveries", authorize(...INVENTORY_ROLES), stockController.listDeliveries);
// "En camino": envios que el tecnico aun no acepta (ya salieron del Deposito).
stockRouter.get("/deliveries/pending", authorize(...INVENTORY_ROLES), stockController.pendingDeliveries);
stockRouter.patch(
  "/deliveries/batches/:batchId/cancel",
  authorize(...INVENTORY_ROLES),
  stockController.cancelDeliveryBatch,
);
// Devoluciones de material de los tecnicos al Deposito (las acepta la mercaderista).
stockRouter.get("/transfers/deposit", authorize(...INVENTORY_ROLES), stockController.depositMaterialReturns);
stockRouter.patch("/usages/:usageId", authorize(...INVENTORY_ROLES), stockController.updateUsage);
stockRouter.delete("/usages/:usageId", authorize(...INVENTORY_ROLES), stockController.removeUsage);

// Carpetas virtuales "Tecnicos" y "Proyectos".
stockRouter.get("/views/technicians", authorize(...INVENTORY_ROLES), stockController.technicians);
stockRouter.get("/views/technicians/:userId", authorize(...INVENTORY_ROLES), stockController.technicianDetail);
stockRouter.patch(
  "/technicians/:userId/materials/:itemId",
  authorize(...INVENTORY_ROLES),
  stockController.adjustTechnicianMaterial,
);
stockRouter.get("/views/projects", authorize(...INVENTORY_ROLES), stockController.projects);
stockRouter.get("/views/projects/:projectId", authorize(...INVENTORY_ROLES), stockController.projectDetail);

stockRouter.get("/movements", authorize(...INVENTORY_ROLES), stockController.movements);

// Informes Excel/PDF.
stockRouter.get("/export", authorize(...INVENTORY_ROLES), stockController.exportReport);
