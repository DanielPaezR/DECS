import { PunchType, Role } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../config/prisma";
import { createTestUser } from "../../../tests/factories";
import { getSummary } from "./time-entries.service";

/** Convierte una hora local de Aruba (UTC-4 fijo, sin horario de verano) a UTC. */
function arubaLocalToUtc(dateStr: string, hhmm: string): Date {
  const [hours, minutes] = hhmm.split(":").map(Number);
  const utcHours = hours + 4;
  return new Date(`${dateStr}T${String(utcHours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00.000Z`);
}

async function punch(userId: string, type: PunchType, dateStr: string, hhmm: string) {
  await prisma.timeEntry.create({
    data: { userId, type, timestamp: arubaLocalToUtc(dateStr, hhmm) },
  });
}

/** Marca una jornada completa (ENTRADA + SALIDA, sin almuerzo) de netHours en el dia dado. */
async function punchFullDay(userId: string, dateStr: string, netHours: number) {
  await punch(userId, PunchType.ENTRADA, dateStr, "08:00");
  const exitHour = 8 + netHours;
  await punch(userId, PunchType.SALIDA, dateStr, `${String(exitHour).padStart(2, "0")}:00`);
}

const WEEKDAYS_AUG_2026 = [
  "2026-08-03",
  "2026-08-04",
  "2026-08-05",
  "2026-08-06",
  "2026-08-07",
  "2026-08-10",
  "2026-08-11",
  "2026-08-12",
  "2026-08-13",
  "2026-08-14",
];

describe("getSummary — clasificacion de horas extra por dia calendario", () => {
  it("no marca horas extra cuando cada dia individual esta dentro de standardDailyMinutes, aunque el rango completo las supere", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    for (const day of WEEKDAYS_AUG_2026) {
      await punchFullDay(user.id, day, 8);
    }

    const [bucket] = await getSummary({
      userId: user.id,
      from: arubaLocalToUtc("2026-08-03", "00:00"),
      to: arubaLocalToUtc("2026-08-15", "00:00"),
    });

    // 10 dias x 8h = 4800 min trabajados en total, pero NINGUN dia individual
    // supero las 480 min (8h) de standardDailyMinutes -> cero horas extra reales.
    expect(bucket.overtimeMinutes).toBe(0);
    expect(bucket.normalMinutes).toBe(10 * 480);
  });

  it("sigue detectando horas extra reales de un dia especifico dentro de un rango multi-dia", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    await punchFullDay(user.id, "2026-08-03", 8); // normal
    await punchFullDay(user.id, "2026-08-04", 10); // 2h extra reales ese dia
    await punchFullDay(user.id, "2026-08-05", 8); // normal

    const [bucket] = await getSummary({
      userId: user.id,
      from: arubaLocalToUtc("2026-08-03", "00:00"),
      to: arubaLocalToUtc("2026-08-06", "00:00"),
    });

    expect(bucket.overtimeMinutes).toBe(120); // exactamente las 2h extra del dia 08-04
    expect(bucket.normalMinutes).toBe(3 * 480); // 8h "normales" contadas cada uno de los 3 dias
  });

  it("una consulta de un solo dia sigue funcionando igual que antes (caso ya cubierto antes del fix)", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    await punchFullDay(user.id, "2026-08-03", 10);

    const [bucket] = await getSummary({ userId: user.id, date: "2026-08-03" });

    expect(bucket.normalMinutes).toBe(480);
    expect(bucket.overtimeMinutes).toBe(120);
  });
});
