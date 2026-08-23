import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import * as agendaEventsController from "./agenda-events.controller";

const MANAGERS = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];

export const agendaEventsRouter = Router();

agendaEventsRouter.use(authenticate);

// Lectura: tambien Trabajador de Campo (agenda personal de solo lectura).
// Crear/editar/borrar sigue exclusivo de los 3 roles de gestion.
agendaEventsRouter.get("/", authorize(...MANAGERS, Role.TRABAJADOR_CAMPO), agendaEventsController.list);
agendaEventsRouter.post("/", authorize(...MANAGERS), agendaEventsController.create);
// Sin chequeo adicional de "es o no el creador" a nivel de ruta: el service decide (creador propio, o Administrador/Gerente).
agendaEventsRouter.patch("/:eventId", authorize(...MANAGERS), agendaEventsController.update);
agendaEventsRouter.delete("/:eventId", authorize(...MANAGERS), agendaEventsController.remove);
