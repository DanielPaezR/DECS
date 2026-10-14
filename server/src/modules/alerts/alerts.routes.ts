import { Router } from "express";
import { authenticate } from "../../middleware/auth.middleware";
import * as alertsController from "./alerts.controller";

export const alertsRouter = Router();

// Sin requireFeature: es solo un contador, y el service ya devuelve 0 para lo
// que el rol no puede atender.
alertsRouter.get("/", authenticate, alertsController.counts);
