import { Router } from "express";
import { Feature } from "@prisma/client";
import { authenticate, authorizeInventory } from "../../middleware/auth.middleware";
import { imageUpload } from "../../config/storage";
import { requireFeature } from "../../middleware/requireFeature.middleware";
import * as inventoryController from "./inventory.controller";

export const inventoryRouter = Router();

// requireFeature no bloquea nunca a TRABAJADOR_CAMPO (ver
// requireFeature.middleware.ts), asi que la lectura abierta de mas abajo
// (Supervisor/Trabajador viendo el catalogo) sigue funcionando igual.
inventoryRouter.use(authenticate, requireFeature(Feature.INVENTARIO));

// Lectura abierta a cualquier autenticado: Supervisor y Trabajador de Campo
// tambien necesitan ver el catalogo para saber que existe al pedir material.
inventoryRouter.get("/", inventoryController.list);

// Carpetas: antes de "/:itemId" para que "folders" no se lea como un id.
inventoryRouter.get("/folders", inventoryController.listFolders);
inventoryRouter.post("/folders", authorizeInventory, imageUpload.single("photo"), inventoryController.createFolder);
inventoryRouter.patch(
  "/folders/:folderId",
  authorizeInventory,
  imageUpload.single("photo"),
  inventoryController.renameFolder,
);
inventoryRouter.delete("/folders/:folderId", authorizeInventory, inventoryController.removeFolder);
// Compras de items que ya existen (con la foto de la factura).
inventoryRouter.get("/purchases", authorizeInventory, inventoryController.listPurchases);
inventoryRouter.post(
  "/purchases",
  authorizeInventory,
  imageUpload.single("invoice"),
  inventoryController.createPurchaseBatch,
);
inventoryRouter.delete("/purchases/:purchaseId", authorizeInventory, inventoryController.removePurchase);
inventoryRouter.post(
  "/:itemId/purchases",
  authorizeInventory,
  imageUpload.single("invoice"),
  inventoryController.createPurchase,
);
inventoryRouter.post("/move", authorizeInventory, inventoryController.moveItems);

inventoryRouter.post("/", authorizeInventory, imageUpload.single("photo"), inventoryController.create);
inventoryRouter.patch("/:itemId", authorizeInventory, imageUpload.single("photo"), inventoryController.update);
inventoryRouter.delete("/:itemId", authorizeInventory, inventoryController.remove);
