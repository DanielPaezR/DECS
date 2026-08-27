import { z } from "zod";

export const locationHistoryQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type LocationHistoryQuery = z.infer<typeof locationHistoryQuerySchema>;
