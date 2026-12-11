import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import * as workLogController from "./work-log.controller";

export const workLogRouter = Router();

// Solo Administrador y Gerente: son horas trabajadas (ni Supervisor ni Mercaderista).
workLogRouter.use(authenticate, authorize(Role.ADMINISTRADOR, Role.GERENTE));

workLogRouter.get("/", workLogController.list);
workLogRouter.get("/export", workLogController.exportFile);
workLogRouter.patch("/:activityId", workLogController.updateTimes);
