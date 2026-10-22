import { PunchType, Role } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../config/prisma";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createTestUser } from "../../../tests/factories";
import {
  generatePayroll,
  getAdjustmentExportRows,
  getPayrollExportRows,
  markPayrollPaid,
  previewPayroll,
} from "./payroll.service";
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

describe("payroll — base de las deducciones segun cada trabajador (3% Pension, 5% AOV, 1.6% AZV)", () => {
  async function workerWithOvertimeDay(flags: { applyInsuranceDeductions?: boolean; deductionsIncludeOvertime?: boolean }) {
    await updateSettings({ pensionRatePct: 3, aovRatePct: 5, azvRatePct: 1.6 });
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, hourlyRate: 20, overtimeHourlyRate: 30 });
    await prisma.user.update({ where: { id: user.id }, data: flags });
    // 08:00-18:00 = 10h: 8 normales ($160) + 2 extra ($60).
    await prisma.timeEntry.create({
      data: { userId: user.id, type: PunchType.ENTRADA, timestamp: arubaLocalToUtc("2026-08-03", "08:00") },
    });
    await prisma.timeEntry.create({
      data: { userId: user.id, type: PunchType.SALIDA, timestamp: arubaLocalToUtc("2026-08-03", "18:00") },
    });
    return user;
  }

  it("por defecto las deducciones se calculan SOLO sobre las horas normales", async () => {
    const worker = await workerWithOvertimeDay({});
    const preview = await previewPayroll({ userId: worker.id, periodStart: "2026-08-03", periodEnd: "2026-08-03" });

    expect(preview.deductionBase).toBe(160);
    expect(preview.pensionDeduction).toBe(4.8); // 3% de 160
    expect(preview.aovDeduction).toBe(8); // 5% de 160
    expect(preview.azvDeduction).toBe(2.56); // 1.6% de 160
    expect(preview.netPay).toBe(204.64); // 220 - 15.36
  });

  it("con 'incluir horas extra' la base es el bruto completo", async () => {
    const worker = await workerWithOvertimeDay({ deductionsIncludeOvertime: true });
    const preview = await previewPayroll({ userId: worker.id, periodStart: "2026-08-03", periodEnd: "2026-08-03" });

    expect(preview.deductionBase).toBe(220);
    expect(preview.pensionDeduction).toBe(6.6);
    expect(preview.aovDeduction).toBe(11);
    expect(preview.azvDeduction).toBe(3.52);
    expect(preview.netPay).toBe(198.88); // 220 - 21.12
  });

  it("a quien no aplica (no establecido legalmente en Aruba) no se le descuenta nada", async () => {
    const worker = await workerWithOvertimeDay({ applyInsuranceDeductions: false });
    const preview = await previewPayroll({ userId: worker.id, periodStart: "2026-08-03", periodEnd: "2026-08-03" });

    expect(preview.deductionBase).toBe(0);
    expect(preview.pensionDeduction + preview.aovDeduction + preview.azvDeduction).toBe(0);
    expect(preview.netPay).toBe(220);
  });

  it("Administrador puede cambiar las dos opciones de un trabajador desde la edicion de usuario", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .patch(`/api/auth/users/${worker.id}`)
      .set(...authHeader(admin.accessToken))
      .send({ applyInsuranceDeductions: false, deductionsIncludeOvertime: true });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ applyInsuranceDeductions: false, deductionsIncludeOvertime: true });
  });
});

describe("payroll — adelantos y descuentos del periodo en el Excel", () => {
  it("lista cada adelanto y descuento (ej. una compra de queso) con fecha, motivo y monto, solo del periodo y activos", async () => {
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, hourlyRate: 20, name: "Ana" });
    const { user: manager } = await createTestUser({ role: Role.ADMINISTRADOR });
    const make = (type: "ADELANTO" | "DESCUENTO", amount: number, reason: string, date: string) =>
      prisma.salaryAdjustment.create({
        data: { userId: worker.id, type, amount, reason, effectiveDate: new Date(`${date}T16:00:00.000Z`), createdById: manager.id },
      });
    await make("ADELANTO", 50, "Adelanto de quincena", "2026-08-05");
    await make("DESCUENTO", 12.5, "Queso", "2026-08-10");
    await make("DESCUENTO", 99, "Fuera del periodo", "2026-09-20");

    const rows = await getAdjustmentExportRows({ from: "2026-08-01", to: "2026-08-31" });

    expect(rows).toEqual([
      { userId: expect.any(String), userName: "Ana", date: "2026-08-05", type: "ADELANTO", reason: "Adelanto de quincena", amount: 50 },
      { userId: expect.any(String), userName: "Ana", date: "2026-08-10", type: "DESCUENTO", reason: "Queso", amount: 12.5 },
    ]);
  });
});
