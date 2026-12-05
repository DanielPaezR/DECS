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

async function setSchedule(userId: string, start: string, end: string) {
  await prisma.user.update({ where: { id: userId }, data: { scheduledStartTime: start, scheduledEndTime: end } });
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

describe("getSummary — filtro de roles (sin userId)", () => {
  it("por default (sin 'roles') solo incluye Trabajador de Campo, para no cambiar el comportamiento de dashboard/reports/payroll", async () => {
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: merchandiser } = await createTestUser({ role: Role.MERCADERISTA });
    await punchFullDay(worker.id, "2026-08-03", 8);
    await punchFullDay(merchandiser.id, "2026-08-03", 8);

    const buckets = await getSummary({ date: "2026-08-03" });

    expect(buckets.map((b) => b.user.id)).toContain(worker.id);
    expect(buckets.map((b) => b.user.id)).not.toContain(merchandiser.id);
  });

  it("con 'roles' explicito (usado por /time-entries/summary) incluye a los roles pedidos, ej. Mercaderista/Administrador", async () => {
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: merchandiser } = await createTestUser({ role: Role.MERCADERISTA });
    const { user: admin } = await createTestUser({ role: Role.ADMINISTRADOR });
    await punchFullDay(worker.id, "2026-08-03", 8);
    await punchFullDay(merchandiser.id, "2026-08-03", 6);
    await punchFullDay(admin.id, "2026-08-03", 5);

    const buckets = await getSummary({
      date: "2026-08-03",
      roles: [Role.TRABAJADOR_CAMPO, Role.MERCADERISTA, Role.ADMINISTRADOR, Role.SUPERVISOR],
    });

    const ids = buckets.map((b) => b.user.id);
    expect(ids).toContain(worker.id);
    expect(ids).toContain(merchandiser.id);
    expect(ids).toContain(admin.id);
  });
});

describe("getSummary — horas extra = lo que pasa de la jornada estandar del dia (el horario solo sirve para avisos)", () => {
  it("con horario configurado, llegar antes o salir despues NO suma extra si el dia no pasa de 8h", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    await setSchedule(user.id, "07:00", "16:00");
    await punch(user.id, PunchType.ENTRADA, "2026-08-03", "06:30"); // antes del horario
    await punch(user.id, PunchType.ALMUERZO_INICIO, "2026-08-03", "12:00");
    await punch(user.id, PunchType.ALMUERZO_FIN, "2026-08-03", "13:30");
    await punch(user.id, PunchType.SALIDA, "2026-08-03", "16:17"); // 8h17m netas

    const [bucket] = await getSummary({ userId: user.id, date: "2026-08-03" });

    expect(bucket.totalMinutes).toBe(497);
    expect(bucket.overtimeMinutes).toBe(17); // con la regla vieja daba 47 (30min antes del horario + 17min despues)
    expect(bucket.normalMinutes).toBe(480);
  });

  it("dentro del horario pero con mas de 8h, lo que pasa de 8h es extra", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    await setSchedule(user.id, "07:00", "17:00");
    await punch(user.id, PunchType.ENTRADA, "2026-08-03", "07:00");
    await punch(user.id, PunchType.SALIDA, "2026-08-03", "17:00"); // 10h

    const [bucket] = await getSummary({ userId: user.id, date: "2026-08-03" });

    expect(bucket.normalMinutes).toBe(480);
    expect(bucket.overtimeMinutes).toBe(120);
  });

  it("sin horario configurado, mismo umbral de la empresa", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    await punch(user.id, PunchType.ENTRADA, "2026-08-03", "05:00");
    await punch(user.id, PunchType.SALIDA, "2026-08-03", "15:00"); // 10h netas

    const [bucket] = await getSummary({ userId: user.id, date: "2026-08-03" });

    expect(bucket.normalMinutes).toBe(480);
    expect(bucket.overtimeMinutes).toBe(120);
  });

  it("se aplica dia por dia en un rango de varios dias", async () => {
    const { user } = await createTestUser({ role: Role.MERCADERISTA });
    await setSchedule(user.id, "07:00", "16:00");
    await punch(user.id, PunchType.ENTRADA, "2026-08-03", "07:00");
    await punch(user.id, PunchType.SALIDA, "2026-08-03", "14:00"); // 7h, 0 extra
    await punch(user.id, PunchType.ENTRADA, "2026-08-04", "06:00");
    await punch(user.id, PunchType.SALIDA, "2026-08-04", "16:00"); // 10h, 2h extra

    const [bucket] = await getSummary({
      userId: user.id,
      from: arubaLocalToUtc("2026-08-03", "00:00"),
      to: arubaLocalToUtc("2026-08-05", "00:00"),
    });

    expect(bucket.overtimeMinutes).toBe(120);
    expect(bucket.normalMinutes).toBe(420 + 480);
    expect(bucket.normalMinutes + bucket.overtimeMinutes).toBe(bucket.totalMinutes);
  });
});
