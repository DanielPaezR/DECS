import { PunchType, Role } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../config/prisma";
import { createTestUser } from "../../../tests/factories";
import { generatePayroll, markPayrollPaid } from "./payroll.service";

function arubaLocalToUtc(dateStr: string, hhmm: string): Date {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return new Date(`${dateStr}T${String(hours + 4).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00.000Z`);
}

async function punchFullDay(userId: string, dateStr: string) {
  await prisma.timeEntry.create({
    data: { userId, type: PunchType.ENTRADA, timestamp: arubaLocalToUtc(dateStr, "08:00") },
  });
  await prisma.timeEntry.create({
    data: { userId, type: PunchType.SALIDA, timestamp: arubaLocalToUtc(dateStr, "16:00") },
  });
}

describe("payroll — no permite doble pago del mismo periodo", () => {
  it("rechaza marcar como PAGADA una segunda corrida BORRADOR del mismo (userId, periodStart, periodEnd)", async () => {
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, hourlyRate: 20 });
    const { user: manager } = await createTestUser({ role: Role.ADMINISTRADOR });
    await punchFullDay(worker.id, "2026-08-03");

    const periodStart = "2026-08-03";
    const periodEnd = "2026-08-03";

    // Generar dos veces el mismo periodo mientras ambas siguen en BORRADOR es
    // un flujo valido por diseno (ej. se agrego una marcacion y se quiere
    // refrescar el numero) — lo que NO debe pasar es que las dos terminen
    // pagadas.
    const runA = await generatePayroll(manager.id, { userId: worker.id, periodStart, periodEnd });
    const runB = await generatePayroll(manager.id, { userId: worker.id, periodStart, periodEnd });
    expect(runA.id).not.toBe(runB.id);

    await markPayrollPaid(runA.id);

    await expect(markPayrollPaid(runB.id)).rejects.toMatchObject({
      errorCode: "PAYROLL_PERIOD_ALREADY_PAID",
    });

    const paidRuns = await prisma.payrollRun.count({
      where: { userId: worker.id, periodStart: runA.periodStart, periodEnd: runA.periodEnd, status: "PAGADA" },
    });
    expect(paidRuns).toBe(1);
  });
});

describe("payroll — el horario configurado del trabajador clasifica las horas ANTES de calcular el pago", () => {
  it("horas fuera del horario configurado se pagan a la tarifa de hora extra del trabajador, no a la normal", async () => {
    const { user: worker } = await createTestUser({
      role: Role.TRABAJADOR_CAMPO,
      hourlyRate: 20,
      overtimeHourlyRate: 30,
    });
    const { user: manager } = await createTestUser({ role: Role.ADMINISTRADOR });
    await prisma.user.update({
      where: { id: worker.id },
      data: { scheduledStartTime: "07:00", scheduledEndTime: "16:00" },
    });

    // 07:00-18:00 = 11h netas; 07:00-16:00 (9h) cae dentro del horario,
    // 16:00-18:00 (2h) queda fuera -> debe pagarse como extra.
    await prisma.timeEntry.create({
      data: { userId: worker.id, type: PunchType.ENTRADA, timestamp: arubaLocalToUtc("2026-08-03", "07:00") },
    });
    await prisma.timeEntry.create({
      data: { userId: worker.id, type: PunchType.SALIDA, timestamp: arubaLocalToUtc("2026-08-03", "18:00") },
    });

    const run = await generatePayroll(manager.id, {
      userId: worker.id,
      periodStart: "2026-08-03",
      periodEnd: "2026-08-03",
    });

    expect(run.normalMinutes).toBe(9 * 60);
    expect(run.overtimeMinutes).toBe(2 * 60);
    expect(run.normalPay.toNumber()).toBe(9 * 20); // 9h a $20/h
    expect(run.overtimePay.toNumber()).toBe(2 * 30); // 2h a $30/h (tarifa de extra del trabajador, no una generica)
  });
});
