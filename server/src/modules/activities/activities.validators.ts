import { z } from "zod";
import { ActivityCategory, ActivityPauseReason, ActivityStatus } from "@prisma/client";

export const createActivitySchema = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  scheduledDate: z.coerce.date().optional(),
  // El body viene de multipart/form-data (mediaUpload): con un solo
  // assignedUserIds, multer/append-field entrega un string suelto en vez de
  // un array de un elemento — el preprocess normaliza ambos casos antes de
  // validar como array.
  assignedUserIds: z.preprocess(
    (value) => (typeof value === "string" ? [value] : value),
    z.array(z.string()).optional(),
  ),
  // Zona de la casa — opcional, no toda actividad es de una zona especifica.
  category: z.nativeEnum(ActivityCategory).optional(),
});

export const updateActivitySchema = z.object({
  title: z.string().min(2).optional(),
  description: z.string().optional(),
  // Nullable ademas de opcional: hace falta poder mandar null explicito para
  // desprogramar una actividad ya programada, no solo dejarla sin fecha al crear.
  scheduledDate: z.coerce.date().nullable().optional(),
  category: z.nativeEnum(ActivityCategory).optional(),
});

export const updateActivityStatusSchema = z.object({
  status: z.nativeEnum(ActivityStatus),
  // Hora en que el tecnico toco Iniciar/Terminar en el telefono. Sin
  // conexion el cambio queda en la cola y llega mas tarde: sin esto el
  // cronometro tomaria la hora de envio. El service la acota (no futuro,
  // no mas de 3 dias atras).
  at: z.coerce.date().optional(),
  // Solo para status PAUSADA: por que se pauso.
  pauseReason: z.nativeEnum(ActivityPauseReason).optional(),
});

export const listActivitiesQuerySchema = z.object({
  status: z.nativeEnum(ActivityStatus).optional(),
  assignedToId: z.string().optional(),
});

export const listScheduledActivitiesQuerySchema = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  /** Filtro "Trabajador" de la Agenda: solo las actividades asignadas a el. */
  userId: z.string().optional(),
});

export const assignWorkerSchema = z.object({
  userId: z.string(),
});

// El motivo es obligatorio: nunca se omite una actividad sin explicar por
// que, es lo que le llega a Administrador/Gerente/Supervisor para poder reprogramarla.
export const skipActivitySchema = z.object({
  reason: z.string().min(1, "El motivo es obligatorio"),
});

export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;
export type SkipActivityInput = z.infer<typeof skipActivitySchema>;
