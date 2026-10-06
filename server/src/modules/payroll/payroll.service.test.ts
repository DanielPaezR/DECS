import { PunchType, Role } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../config/prisma";
import { createTestUser } from "../../../tests/factories";
import { generatePayroll, getPayrollExportRows, markPayrollPaid, previewPayroll } from "./payroll.service";
import { updateSettings } from "../settings/settings.service";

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

describe("payroll — deducciones de seguros/pension (Pension, AOV, AZV) como % del sueldo bruto", () => {
  it("sin tasas configuradas (default 0) la liquidacion queda igual que antes", async () => {
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, hourlyRate: 20 });
    await punchFullDay(worker.id, "2026-08-03");

    const preview = await previewPayroll({ userId: worker.id, periodStart: "2026-08-03", periodEnd: "2026-08-03" });

    expect(preview.pensionDeduction).toBe(0);
    expect(preview.aovDeduction).toBe(0);
    expect(preview.azvDeduction).toBe(0);
    expect(preview.netPay).toBe(160); // 8h a $20, sin descuentos
  });

  it("aplica cada tasa sobre el bruto, las resta del neto y las guarda como snapshot en la corrida", async () => {
    await updateSettings({ pensionRatePct: 2, aovRatePct: 6, azvRatePct: 1 });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, hourlyRate: 20 });
    const { user: manager } = await createTestUser({ role: Role.ADMINISTRADOR });
    await punchFullDay(worker.id, "2026-08-03"); // bruto = 160

    const run = await generatePayroll(manager.id, {
      userId: worker.id,
      periodStart: "2026-08-03",
      periodEnd: "2026-08-03",
    });

    expect(run.pensionDeduction.toNumber()).toBe(3.2);
    expect(run.aovDeduction.toNumber()).toBe(9.6);
    expect(run.azvDeduction.toNumber()).toBe(1.6);
    expect(run.netPay.toNumber()).toBe(145.6); // 160 - 3.2 - 9.6 - 1.6

    // Cambiar las tasas despues NO reescribe la corrida ya generada.
    await updateSettings({ pensionRatePct: 10 });
    const reloaded = await prisma.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(reloaded.pensionDeduction.toNumber()).toBe(3.2);
  });
});

describe("payroll — datos para el Excel de horas y pago", () => {
  it("incluye una fila por trabajador activo que marca horario, con horas, bruto, seguros y neto; sin tarifa no rompe", async () => {
    await updateSettings({ pensionRatePct: 2, aovRatePct: 6, azvRatePct: 1 });
    const { user: withRate } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, hourlyRate: 20, name: "Con Tarifa" });
    const { user: noRate } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Sin Tarifa" });
    await createTestUser({ role: Role.GERENTE, name: "No Marca" });
    await punchFullDay(withRate.id, "2026-08-03");
    await punchFullDay(noRate.id, "2026-08-03");

    const rows = await getPayrollExportRows({ from: "2026-08-03", to: "2026-08-03" });

    expect(rows.map((r) => r.user.name).sort()).toEqual(["Con Tarifa", "Sin Tarifa"]);
    const withRow = rows.find((r) => r.user.id === withRate.id)!;
    expect(withRow).toMatchObject({ normalMinutes: 480, normalPay: 160, pensionDeduction: 3.2, netPay: 145.6, rateMissing: false });
    const noRow = rows.find((r) => r.user.id === noRate.id)!;
    expect(noRow).toMatchObject({ normalMinutes: 480, normalPay: 0, netPay: 0, rateMissing: true });
  });

  it("no se bloquea por un periodo ya pagado (es solo lectura del periodo pedido)", async () => {
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, hourlyRate: 20 });
    const { user: manager } = await createTestUser({ role: Role.ADMINISTRADOR });
    await punchFullDay(worker.id, "2026-08-03");
    const run = await generatePayroll(manager.id, { userId: worker.id, periodStart: "2026-08-03", periodEnd: "2026-08-03" });
    await markPayrollPaid(run.id);

    const rows = await getPayrollExportRows({ from: "2026-08-03", to: "2026-08-03" });
    expect(rows.find((r) => r.user.id === worker.id)?.normalPay).toBe(160);
  });
});
