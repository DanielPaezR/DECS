import { z } from "zod";
import { AdvanceRequestStatus } from "@prisma/client";

export const createAdvanceSchema = z.object({
  amount: z.number().positive().max(100000),
  note: z.string().trim().max(300).optional(),
});

export const resolveAdvanceSchema = z.object({
  approved: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

export const listAdvancesQuerySchema = z.object({
  status: z.nativeEnum(AdvanceRequestStatus).optional(),
});
