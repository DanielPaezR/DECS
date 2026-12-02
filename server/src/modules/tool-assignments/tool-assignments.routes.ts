import { Router } from "express";
import { Feature } from "@prisma/client";
import { authenticate, authorize, INVENTORY_ROLES } from "../../middleware/auth.middleware";
import { requireFeature } from "../../middleware/requireFeature.middleware";
import * as toolAssignmentsController from "./tool-assignments.controller";

export const toolAssignmentsRouter = Router();

// requireFeature no bloquea nunca a TRABAJADOR_CAMPO, asi que /mine (abajo)
// sigue funcionando igual sin importar el estado de esta Feature.
toolAssignmentsRouter.use(authenticate, requireFeature(Feature.INVENTARIO));

// "Mis herramientas": el propio Trabajador de Campo, sobre sus asignaciones
// activas — antes el router entero estaba gateado a INVENTORY_ROLES, lo que
// lo hubiera bloqueado tambien a esto. Sin authorize a nivel de ruta: el
// service ya filtra por userId, no hay gestion ajena posible aca.
toolAssignmentsRouter.get("/mine", toolAssignmentsController.listMine);
// Herramientas que el Deposito le envio y todavia no acepto; aceptar/rechazar.
toolAssignmentsRouter.get("/pending-mine", toolAssignmentsController.listPendingMine);
toolAssignmentsRouter.patch("/:id/accept", toolAssignmentsController.resolveAssignment);

// "Que hay en mi Ban" -- mismo criterio que /mine, el service valida que el
// vehiculo (?vehicleId=) sea del trabajador o que sea gestion de inventario.
toolAssignmentsRouter.get("/vehicle-mine", toolAssignmentsController.listVehicleMine);

// GET no estaba en la lista original de rutas del pedido, pero sin ella no
// hay forma de mostrar en el cliente que herramienta tiene cada quien para
// poder marcarla como devuelta.
toolAssignmentsRouter.get("/", authorize(...INVENTORY_ROLES), toolAssignmentsController.list);
toolAssignmentsRouter.post("/", authorize(...INVENTORY_ROLES), toolAssignmentsController.create);
toolAssignmentsRouter.patch(
  "/:assignmentId/return",
  authorize(...INVENTORY_ROLES),
  toolAssignmentsController.returnAssignment,
);

// Transferencia entre trabajadores: sin authorize a nivel de ruta, el
// service decide (quien tiene la herramienta a cargo puede pedirla, solo
// quien la recibe puede resolverla) — mismo criterio que /mine arriba.
toolAssignmentsRouter.post(
  "/:assignmentId/transfer-requests",
  toolAssignmentsController.requestTransfer,
);
toolAssignmentsRouter.get("/transfer-requests/mine", toolAssignmentsController.listMyTransferRequests);
toolAssignmentsRouter.get(
  "/transfer-requests/vehicle-mine",
  toolAssignmentsController.listVehicleTransferRequests,
);
toolAssignmentsRouter.get(
  "/transfer-requests/deposit",
  authorize(...INVENTORY_ROLES),
  toolAssignmentsController.listDepositTransferRequests,
);
toolAssignmentsRouter.patch("/transfer-requests/:id/resolve", toolAssignmentsController.resolveTransfer);
