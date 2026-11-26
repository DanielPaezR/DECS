import { z } from "zod";

const timeWindowSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Formato de hora inválido, usa HH:mm (ej. 06:30)");

export const updateSettingsSchema = z
  .object({
    officeLatitude: z.number().min(-90).max(90).optional(),
    officeLongitude: z.number().min(-180).max(180).optional(),
    officeRadiusMeters: z.number().int().positive().optional(),
    morningWindowStart: timeWindowSchema.optional(),
    morningWindowEnd: timeWindowSchema.optional(),
    afternoonWindowStart: timeWindowSchema.optional(),
    afternoonWindowEnd: timeWindowSchema.optional(),
    // Umbral en minutos para horas extra (ver CompanySettings.standardDailyMinutes
    // en schema.prisma, y time-entries.service.ts::getSummary que lo consume) --
    // faltaba en este schema, asi que no habia forma de cambiarlo via API aunque
    // el campo existiera en la tabla desde el fix del calculo de horas extra.
    standardDailyMinutes: z.number().int().positive().optional(),
    // Cronometro de descanso (ver CompanySettings.lunchStartTime/breakMinutes).
    lunchStartTime: timeWindowSchema.optional(),
    breakMinutes: z.number().int().min(1).max(480).optional(),
    // Tasas (%) de Pension/AOV/AZV sobre el sueldo bruto -- ver CompanySettings
    // en schema.prisma y payroll.service.ts::computePayroll.
    pensionRatePct: z.number().min(0).max(100).optional(),
    aovRatePct: z.number().min(0).max(100).optional(),
    azvRatePct: z.number().min(0).max(100).optional(),
  })
  // Comparacion lexicografica valida porque timeWindowSchema exige HH:mm de 2
  // digitos (24h) -- sin este chequeo, invertir accidentalmente start/end deja
  // la ventana silenciosamente inalcanzable (isWithinWindow nunca es true) y
  // los recordatorios de esa ventana dejan de mandarse sin ningun error visible.
  .refine(
    (data) => !data.morningWindowStart || !data.morningWindowEnd || data.morningWindowStart < data.morningWindowEnd,
    { message: "morningWindowStart debe ser anterior a morningWindowEnd", path: ["morningWindowEnd"] },
  )
  .refine(
    (data) =>
      !data.afternoonWindowStart || !data.afternoonWindowEnd || data.afternoonWindowStart < data.afternoonWindowEnd,
    { message: "afternoonWindowStart debe ser anterior a afternoonWindowEnd", path: ["afternoonWindowEnd"] },
  );

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
