import { z } from "zod";
import { EvidenceStatus } from "@prisma/client";

// "Es la ultima evidencia": al subirla, la actividad queda terminada a esa
// hora (por revisar). finishedAt = cuando el tecnico la mando (puede llegar
// mas tarde si se subio sin señal).
const finishFields = {
  finish: z.preprocess((value) => value === true || value === "true", z.boolean()).optional(),
  finishedAt: z.coerce.date().optional(),
  // Id de la cola de subidas del telefono (ver Evidence.clientUploadId).
  clientUploadId: z.string().trim().min(8).max(64).optional(),
};

export const uploadEvidenceSchema = z.object({
  description: z.string().trim().min(1, "La descripción es obligatoria").max(500),
  ...finishFields,
});

export const reviewEvidenceSchema = z.object({
  status: z.enum([EvidenceStatus.APROBADA, EvidenceStatus.RECHAZADA]),
  reviewComment: z.string().max(500).optional(),
});

export const listEvidencesQuerySchema = z.object({
  status: z.nativeEnum(EvidenceStatus).optional(),
  projectId: z.string().optional(),
  activityId: z.string().optional(),
});

export const registerEvidenceVideoSchema = z.object({
  publicId: z.string().trim().min(1).max(300),
  description: z.string().trim().min(1, "La descripción es obligatoria").max(500),
  ...finishFields,
});

export type UploadEvidenceInput = z.infer<typeof uploadEvidenceSchema>;
export type ReviewEvidenceInput = z.infer<typeof reviewEvidenceSchema>;
