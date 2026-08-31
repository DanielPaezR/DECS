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
