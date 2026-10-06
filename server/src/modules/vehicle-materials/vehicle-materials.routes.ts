import { Router } from "express";
import { Feature } from "@prisma/client";
import { authenticate, authorize, INVENTORY_ROLES } from "../../middleware/auth.middleware";
import { requireFeature } from "../../middleware/requireFeature.middleware";
import * as vehicleMaterialsController from "./vehicle-materials.controller";

export const vehicleMaterialsRouter = Router();

// Misma Feature que vehiculos/herramientas: requireFeature no bloquea nunca a
// TRABAJADOR_CAMPO, asi que el autoservicio del tecnico (abajo) no depende
// de ella. Sin authorize a nivel de ruta salvo la cola de gestion: el service
// decide (dueño de la Ban, o gestion).
vehicleMaterialsRouter.use(authenticate, requireFeature(Feature.INVENTARIO));

vehicleMaterialsRouter.get("/", vehicleMaterialsController.listStock);
vehicleMaterialsRouter.post("/", vehicleMaterialsController.addStock);

vehicleMaterialsRouter.get("/transfers/mine", vehicleMaterialsController.listMyTransfers);
vehicleMaterialsRouter.get("/transfers/destinations", vehicleMaterialsController.listDestinations);
vehicleMaterialsRouter.get("/transfers", authorize(...INVENTORY_ROLES), vehicleMaterialsController.listAllTransfers);
vehicleMaterialsRouter.post("/transfers", vehicleMaterialsController.requestTransfer);
vehicleMaterialsRouter.patch("/transfers/:id/resolve", vehicleMaterialsController.resolveTransfer);
