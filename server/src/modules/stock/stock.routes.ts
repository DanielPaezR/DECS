import { Router } from "express";
import { Feature } from "@prisma/client";
import { authenticate, authorizeInventory } from "../../middleware/auth.middleware";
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
stockRouter.post("/deliveries", authorizeInventory, stockController.createDelivery);
stockRouter.get("/deliveries", authorizeInventory, stockController.listDeliveries);
// "En camino": envios que el tecnico aun no acepta (ya salieron del Deposito).
stockRouter.get("/deliveries/pending", authorizeInventory, stockController.pendingDeliveries);
stockRouter.patch(
  "/deliveries/batches/:batchId/cancel",
  authorizeInventory,
  stockController.cancelDeliveryBatch,
);
// Devoluciones de material de los tecnicos al Deposito (las acepta la mercaderista).
stockRouter.get("/transfers/deposit", authorizeInventory, stockController.depositMaterialReturns);
stockRouter.patch("/usages/:usageId", authorizeInventory, stockController.updateUsage);
stockRouter.delete("/usages/:usageId", authorizeInventory, stockController.removeUsage);

// Carpetas virtuales "Tecnicos" y "Proyectos".
stockRouter.get("/views/technicians", authorizeInventory, stockController.technicians);
stockRouter.get("/views/technicians/:userId", authorizeInventory, stockController.technicianDetail);
stockRouter.patch(
  "/technicians/:userId/materials/:itemId",
  authorizeInventory,
  stockController.adjustTechnicianMaterial,
);
stockRouter.get("/views/projects", authorizeInventory, stockController.projects);
stockRouter.get("/views/projects/:projectId", authorizeInventory, stockController.projectDetail);

stockRouter.get("/movements", authorizeInventory, stockController.movements);

// Informes Excel/PDF.
stockRouter.get("/export", authorizeInventory, stockController.exportReport);
