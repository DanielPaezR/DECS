import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import * as workLogController from "./work-log.controller";

export const workLogRouter = Router();

// Gestion + Mercaderista: es quien llevaba esta tabla a mano.
workLogRouter.use(authenticate, authorize(Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR, Role.MERCADERISTA));

workLogRouter.get("/", workLogController.list);
workLogRouter.get("/export", workLogController.exportFile);
workLogRouter.patch("/:activityId", workLogController.updateTimes);
