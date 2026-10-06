import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import type { UpdateSettingsInput } from "./settings.validators";

// Singleton: siempre la misma fila (id fijo). El default de la columna "id"
// tambien es 1, asi que un create() sin id explicito cae en la misma fila si
// dos requests concurrentes intentan crearla por primera vez a la vez.
const SETTINGS_ID = 1;

export async function getSettings() {
  const existing = await prisma.companySettings.findUnique({ where: { id: SETTINGS_ID } });
  if (existing) {
    return existing;
  }
  // Primera lectura (tabla vacia): un upsert concurrente NO es seguro aca --
  // dos requests que no ven la fila intentan crearla a la vez y una falla con
  // "Unique constraint failed on id" (P2002). Pasa en la practica porque
  // varios caminos (getSummary, computePayroll...) leen los settings en
  // paralelo. Quien pierde la carrera simplemente relee la fila ya creada.
  try {
    return await prisma.companySettings.create({ data: { id: SETTINGS_ID } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return prisma.companySettings.findUniqueOrThrow({ where: { id: SETTINGS_ID } });
    }
    throw error;
  }
}

export async function updateSettings(input: UpdateSettingsInput) {
  return prisma.companySettings.upsert({
    where: { id: SETTINGS_ID },
    update: input,
    create: { id: SETTINGS_ID, ...input },
  });
}
