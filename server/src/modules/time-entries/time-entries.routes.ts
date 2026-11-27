import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import { imageUpload } from "../../config/storage";
import * as timeEntriesController from "./time-entries.controller";

const MANAGERS = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];

export const timeEntriesRouter = Router();

timeEntriesRouter.use(authenticate);
// imageUpload.single("photo") es siempre multer, pero opcional: sin una foto
// adjunta (los otros 3 tipos de marcacion nunca mandan una) simplemente no
// llena req.file, sigue funcionando exactamente igual que antes. Solo
// ENTRADA la exige, y eso se valida en el service (createTimeEntry), no aca
// -- mismo criterio que el resto de las reglas de la maquina de estados.
timeEntriesRouter.post("/", imageUpload.single("photo"), timeEntriesController.create);
timeEntriesRouter.post("/auto-check", timeEntriesController.autoCheck);
timeEntriesRouter.get("/mine", timeEntriesController.listMine);
timeEntriesRouter.get("/summary/mine", timeEntriesController.summaryMine);
timeEntriesRouter.get("/today/mine", timeEntriesController.todayMine);
timeEntriesRouter.get("/summary", authorize(...MANAGERS), timeEntriesController.summary);
// Hoja de horas (Administrador/Gerente): cargar una marcacion que falto y exportar el informe.
timeEntriesRouter.post("/manual", authorize(Role.ADMINISTRADOR, Role.GERENTE), timeEntriesController.createManual);
timeEntriesRouter.get("/export", authorize(Role.ADMINISTRADOR, Role.GERENTE), timeEntriesController.exportHours);
timeEntriesRouter.get("/", authorize(...MANAGERS), timeEntriesController.list);
timeEntriesRouter.patch("/:timeEntryId", authorize(...MANAGERS), timeEntriesController.update);
// Borrar una marcacion cargada por error: solo quien puede cargar marcaciones a mano.
timeEntriesRouter.delete("/:timeEntryId", authorize(Role.ADMINISTRADOR, Role.GERENTE), timeEntriesController.remove);
