import { Router } from "express";
import { Feature } from "@prisma/client";
import { authenticate, authorizeInventory } from "../../middleware/auth.middleware";
import { requireFeature } from "../../middleware/requireFeature.middleware";
import { imageUpload } from "../../config/storage";
import * as fuelRequestsController from "./fuel-requests.controller";

export const fuelRequestsRouter = Router();

// requireFeature no bloquea nunca a TRABAJADOR_CAMPO, asi que crear/ver la
// propia solicitud (abajo) sigue funcionando igual sin importar el estado
// de esta Feature -- mismo criterio que material-requests.routes.ts.
fuelRequestsRouter.use(authenticate, requireFeature(Feature.INVENTARIO));

// Cola de trabajo de Mercaderista/Administrador/Gerente.
fuelRequestsRouter.get("/", authorizeInventory, fuelRequestsController.list);

// Historial propio: cualquier autenticado ve solo lo que el mismo pidio (el
// service filtra por requestedById, no hay authorize a nivel de ruta).
fuelRequestsRouter.get("/mine", fuelRequestsController.listMine);

// Crear la solicitud: el service decide si puede (dueño del vehiculo o
// gestion de flota) -- sin authorize a nivel de ruta, mismo criterio que
// POST /material-requests.
fuelRequestsRouter.post("/", fuelRequestsController.create);

fuelRequestsRouter.patch(
  "/:requestId/resolve",
  authorizeInventory,
  imageUpload.single("invoice"),
  fuelRequestsController.resolve,
);
