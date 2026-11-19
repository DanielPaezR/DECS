import { z } from "zod";

export const listToolAssignmentsQuerySchema = z.object({
  userId: z.string().optional(),
  vehicleId: z.string().optional(),
  // Historial completo de UN producto (todos los holders, activos e
  // historicos) -- "historial del producto individual" del pedido original,
  // ver tool-assignments.service.ts::listToolAssignments.
  itemId: z.string().optional(),
  // true = todavia la tiene (returnedAt null), false = ya devuelta.
  // z.coerce.boolean() NO sirve aca: Boolean("false") es true en JS, asi que
  // ?active=false terminaria pidiendo las activas igual — hay que comparar
  // el string a mano.
  active: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
});

// El holder es una persona O un vehiculo (la Ban como mini-inventario
// movil), nunca ambos.
export const createToolAssignmentSchema = z
  .object({
    itemId: z.string().min(1),
    userId: z.string().min(1).optional(),
    vehicleId: z.string().min(1).optional(),
    condition: z.string().trim().optional(),
  })
  .refine((data) => Boolean(data.userId) !== Boolean(data.vehicleId), {
    message: "Debe indicar exactamente un destino: userId o vehicleId",
    path: ["userId"],
  });

// Mismo criterio: el destino de la transferencia es una persona, un
// vehiculo o el Deposito (devolucion) -- exactamente uno.
export const createToolTransferRequestSchema = z
  .object({
    toUserId: z.string().min(1).optional(),
    toVehicleId: z.string().min(1).optional(),
    toDeposit: z.boolean().optional(),
  })
  .refine((data) => [Boolean(data.toUserId), Boolean(data.toVehicleId), Boolean(data.toDeposit)].filter(Boolean).length === 1, {
    message: "Debe indicar exactamente un destino: toUserId, toVehicleId o toDeposit",
    path: ["toUserId"],
  });

export const resolveToolTransferRequestSchema = z.object({
  approved: z.boolean(),
  note: z.string().trim().optional(),
});

export type ListToolAssignmentsQuery = z.infer<typeof listToolAssignmentsQuerySchema>;
export type CreateToolAssignmentInput = z.infer<typeof createToolAssignmentSchema>;
export type CreateToolTransferRequestInput = z.infer<typeof createToolTransferRequestSchema>;
export type ResolveToolTransferRequestInput = z.infer<typeof resolveToolTransferRequestSchema>;
