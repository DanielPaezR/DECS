import { PunchType, Role } from "@prisma/client";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

async function download(url: string, token: string) {
  const res = await request(app)
    .get(url)
    .set(...authHeader(token))
    .buffer(true)
    .parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => callback(null, Buffer.concat(chunks)));
    });
  expect(res.status).toBe(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(res.body as ArrayBuffer);
  return workbook;
}

// Hora de Aruba (UTC-4 fijo).
function aruba(date: string, time: string): Date {
  return new Date(`${date}T${time}:00-04:00`);
}

async function punchDay(userId: string, date: string, times: { entrada: string; lunchStart?: string; lunchEnd?: string; salida: string }) {
  const rows: { type: PunchType; at: Date }[] = [{ type: PunchType.ENTRADA, at: aruba(date, times.entrada) }];
  if (times.lunchStart && times.lunchEnd) {
    rows.push({ type: PunchType.ALMUERZO_INICIO, at: aruba(date, times.lunchStart) });
    rows.push({ type: PunchType.ALMUERZO_FIN, at: aruba(date, times.lunchEnd) });
  }
  rows.push({ type: PunchType.SALIDA, at: aruba(date, times.salida) });
  await prisma.timeEntry.createMany({ data: rows.map((row) => ({ userId, type: row.type, timestamp: row.at })) });
}

describe("Excel de horas con el formato de la hoja individual", () => {
  it("lista todos los dias del periodo con registradas / descanso / regulares, y los dias sin trabajo en rojo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Byron Vega" });
    // 8/26: 08:00 a 17:00 con almuerzo de 45 min => registradas 9.00, descanso 0.75, trabajadas 8.25 (8.00 regulares + 0.25 extra)
    await punchDay(worker.user.id, "2026-08-26", { entrada: "08:00", lunchStart: "12:00", lunchEnd: "12:45", salida: "17:00" });
    // 8/27: medio dia sin almuerzo => 5.00 registradas
    await punchDay(worker.user.id, "2026-08-27", { entrada: "08:00", salida: "13:00" });

    const workbook = await download(
      `/api/time-entries/export?from=2026-08-26&to=2026-08-29&userId=${worker.user.id}`,
      admin.accessToken,
    );
    const sheet = workbook.getWorksheet("Byron Vega")!;
    expect(sheet).toBeDefined();
    expect(String(sheet.getCell(1, 1).value)).toContain("Individual RAW TIMESHEET");

    // Dia 8/26 (renglon 3)
    expect(sheet.getCell(3, 2).value).toBe("Wednesday");
    expect(sheet.getCell(3, 4).value).toBe(9);
    expect(sheet.getCell(3, 5).value).toBe(0.75);
    expect(sheet.getCell(3, 6).value).toBe(8);
    expect(String(sheet.getCell(2, 7).value)).toBe("Overtime Hours");
    expect(sheet.getCell(3, 7).value).toBe(0.25);

    // Dia 8/27 (renglon 4): 5.00 registradas, sin descanso
    expect(sheet.getCell(4, 4).value).toBe(5);
    expect(sheet.getCell(4, 5).value).toBe(0);

    // 8/28 y 8/29 existen aunque no hubo marcaciones, en rojo
    expect(sheet.getCell(5, 2).value).toBe("Friday");
    expect(sheet.getRow(5).font?.color?.argb).toBe("FFFF0000");
    expect(sheet.getCell(6, 2).value).toBe("Saturday");

    // Hojas de apoyo: el detalle de marcaciones sigue disponible.
    expect(workbook.worksheets.map((s) => s.name)).toContain("Detalle de marcaciones");
  });

  it("con pago: total bruto, descuentos con fecha y total a pagar", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Jaime Chimbo" });
    await prisma.user.update({
      where: { id: worker.user.id },
      data: { hourlyRate: 20, overtimeHourlyRate: 30, applyInsuranceDeductions: false },
    });
    await punchDay(worker.user.id, "2026-08-26", { entrada: "08:00", lunchStart: "12:00", lunchEnd: "13:00", salida: "17:00" });
    await prisma.salaryAdjustment.create({
      data: {
        userId: worker.user.id,
        type: "ADELANTO",
        amount: 50,
        reason: "Adelanto de quincena",
        effectiveDate: aruba("2026-08-27", "09:00"),
        createdById: admin.user.id,
      },
    });

    const workbook = await download(
      `/api/payroll/export?from=2026-08-26&to=2026-08-28&userId=${worker.user.id}`,
      admin.accessToken,
    );
    const sheet = workbook.getWorksheet("Jaime Chimbo")!;
    // 8/26: 08:00-17:00 menos 1 h de almuerzo = 8 h regulares => bruto 8 x 20 = 160
    expect(sheet.getCell(3, 4).value).toBe(9);
    expect(sheet.getCell(3, 5).value).toBe(1);
    expect(sheet.getCell(3, 6).value).toBe(8);

    const right: Record<string, unknown> = {};
    sheet.eachRow((row) => {
      const label = row.getCell(6).value;
      if (typeof label === "string" && label && row.getCell(5).value !== null) {
        right[label] = row.getCell(5).value;
      }
    });
    expect(right["Total Bruto"]).toBe(160);
    expect(right["Adelanto de quincena - 27 Aug"]).toBe(50);
    expect(right["Total a Pagar"]).toBe(110);
  });
});
