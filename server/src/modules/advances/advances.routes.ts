import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import * as advancesController from "./advances.controller";

export const advancesRouter = Router();

advancesRouter.use(authenticate);

// Quienes cobran por horas y pueden pedir adelanto: el resto (Administrador/
// Gerente) no tiene a quien pedirselo.
advancesRouter.post("/", authorize(Role.TRABAJADOR_CAMPO, Role.MERCADERISTA, Role.SUPERVISOR), advancesController.create);
advancesRouter.get("/mine", authorize(Role.TRABAJADOR_CAMPO, Role.MERCADERISTA, Role.SUPERVISOR), advancesController.mine);

// Cola de aprobacion: Administrador/Gerente (mismo criterio que sueldos).
advancesRouter.get("/", authorize(Role.ADMINISTRADOR, Role.GERENTE), advancesController.list);
advancesRouter.patch("/:id/resolve", authorize(Role.ADMINISTRADOR, Role.GERENTE), advancesController.resolve);
