import { z } from "zod";
import { FuelRequestStatus } from "@prisma/client";

export const listFuelRequestsQuerySchema = z.object({
  status: z.nativeEnum(FuelRequestStatus).optional(),
  // Dia de la tanqueada (YYYY-MM-DD); si todavia no se tanqueo, el dia en que se pidio.
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato de fecha invalido, usa YYYY-MM-DD").optional(),
});

// El trabajador solo pide "necesito tanquear esta Ban" -- no conoce
// costo/litros/odometro todavia, no esta en el surtidor (ver comentario en
// schema.prisma sobre FuelRequest). Mismo patron plano que
// createMaterialRequestSchema (vehicleId en el body, no en la URL) en vez de
// anidar bajo /vehicles/:id -- evita acoplar este modulo nuevo a las rutas
// de vehicles.routes.ts.
export const createFuelRequestSchema = z.object({
  vehicleId: z.string().min(1),
  note: z.string().trim().min(1).optional(),
});

// Al completar, el Mercaderista carga los datos reales del FuelLog (mismos
// campos que createFuelLogSchema en vehicles.validators.ts) -- al rechazar,
// no hace falta ninguno. discriminatedUnion exige el shape correcto segun
// "status" en vez de dejar todos los campos sueltos como opcionales.
export const resolveFuelRequestSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal(FuelRequestStatus.COMPLETADA),
    date: z.coerce.date(),
    // z.coerce: llega como texto cuando viene con la foto de la factura (multipart).
    cost: z.coerce.number().positive(),
    liters: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().positive().optional()),
    odometerReading: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().int().min(0).optional()),
    resolutionNote: z.string().trim().optional(),
  }),
  z.object({
    status: z.literal(FuelRequestStatus.RECHAZADA),
    resolutionNote: z.string().trim().optional(),
  }),
]);

export type ListFuelRequestsQuery = z.infer<typeof listFuelRequestsQuerySchema>;
export type CreateFuelRequestInput = z.infer<typeof createFuelRequestSchema>;
export type ResolveFuelRequestInput = z.infer<typeof resolveFuelRequestSchema>;
