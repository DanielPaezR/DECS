import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildTimesheetWorkbook, eachDateKey, formatDayMonth, formatUsDate } from "./timesheetWorkbook";
import type { TimesheetDay, TimesheetWorker } from "./timesheetWorkbook";

const h = (hours: number) => Math.round(hours * 60);

async function readBack(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  return workbook;
}

function cellText(sheet: ExcelJS.Worksheet, row: number, col: number): string {
  const value = sheet.getCell(row, col).value;
  return value === null || value === undefined ? "" : String(value);
}

// Un tramo como el de la hoja original: miercoles 8/26 al viernes 8/28 + domingo.
const DAYS: TimesheetDay[] = [
  { date: "2026-08-26", trackedMinutes: h(9), breakMinutes: h(0.98), regularMinutes: h(8), overtimeMinutes: 0 },
  { date: "2026-08-27", trackedMinutes: h(5.21), breakMinutes: 0, regularMinutes: h(5.21), overtimeMinutes: 0 },
  { date: "2026-08-28", trackedMinutes: h(8.67), breakMinutes: h(0.8), regularMinutes: h(7.87), overtimeMinutes: 0 },
  // 8/29 y 8/30 sin marcaciones (el domingo debe salir en rojo, como en la original)
];

describe("fechas del periodo", () => {
  it("lista todos los dias de [from, to] incluyendo ambos extremos y cruza el fin de mes", () => {
    expect(eachDateKey("2026-08-30", "2026-09-02")).toEqual(["2026-08-30", "2026-08-31", "2026-09-01", "2026-09-02"]);
    expect(eachDateKey("2026-08-26", "2026-08-26")).toEqual(["2026-08-26"]);
  });

  it("formatea fechas como la hoja original (m/d/yyyy y '26 Aug')", () => {
    expect(formatUsDate("2026-09-05")).toBe("9/5/2026");
    expect(formatDayMonth("2026-08-26")).toBe("26 Aug");
  });
});

describe("hoja de horas individual (formato de Jibble)", () => {
  it("una hoja por trabajador: titulo, encabezados, un renglon por dia, ceros en rojo y total de horas", async () => {
    const worker: TimesheetWorker = { name: "Byron Vega", days: DAYS };
    const buffer = await buildTimesheetWorkbook({
      from: "2026-08-26",
      to: "2026-08-30",
      workers: [worker],
      summary: { title: "Resumen", columns: ["a"], rows: [] },
    });
    const workbook = await readBack(buffer);

    // Un solo trabajador: solo su hoja (sin "Resumen").
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Byron Vega"]);
    const sheet = workbook.getWorksheet("Byron Vega")!;

    expect(cellText(sheet, 1, 1)).toContain("Individual RAW TIMESHEET");
    expect(cellText(sheet, 1, 1)).toContain("8/26/2026 - 8/30/2026");
    expect([1, 2, 3, 4, 5, 6].map((col) => cellText(sheet, 2, col))).toEqual([
      "Date",
      "Day",
      "Full Name",
      "Tracked Hours",
      "Break Hours (unpaid)",
      "Regular Hours",
    ]);

    // Renglon 3 = 8/26 (miercoles): 9.00 / 0.98 / 8.00
    expect(cellText(sheet, 3, 2)).toBe("Wednesday");
    expect(cellText(sheet, 3, 3)).toBe("Byron Vega");
    expect(sheet.getCell(3, 4).value).toBe(9);
    expect(sheet.getCell(3, 5).value).toBe(0.98);
    expect(sheet.getCell(3, 6).value).toBe(8);
    expect(sheet.getCell(3, 1).numFmt).toBe("m/d/yyyy");
    // 8/28: tracked 8.67 - break 0.80 = regular 7.87
    expect(sheet.getCell(5, 6).value).toBe(7.87);

    // Todos los dias del periodo aparecen: 8/29 (sabado) y 8/30 (domingo) sin trabajo, en rojo.
    expect(cellText(sheet, 6, 2)).toBe("Saturday");
    expect(cellText(sheet, 7, 2)).toBe("Sunday");
    expect(sheet.getRow(7).font?.color?.argb).toBe("FFFF0000");
    expect(sheet.getCell(7, 4).value).toBe(0);
    // Un dia trabajado NO va en rojo.
    expect(sheet.getRow(3).font?.color?.argb).toBeUndefined();

    // Total de horas = suma de regulares, resaltado en amarillo.
    expect(cellText(sheet, 9, 2)).toBe("Total Horas");
    expect(sheet.getCell(9, 3).value).toBe(21.08);
    expect((sheet.getCell(9, 3).fill as ExcelJS.FillPattern).fgColor?.argb).toBe("FFFFFF00");
  });

  it("con pago: total bruto, cada descuento con su fecha, y total a pagar resaltado", async () => {
    const worker: TimesheetWorker = {
      name: "Byron Vega",
      days: DAYS,
      pay: {
        hourlyRate: 20,
        overtimeHourlyRate: null,
        grossPay: 421.6,
        deductions: [
          { label: "Qso Cmron - 26 Aug", amount: 50 },
          { label: "Prestamo - 16 Sep", amount: 200 },
          { label: "Pensión 3%", amount: 12.65 },
        ],
        netPay: 158.95,
        rateMissing: false,
      },
    };
    const buffer = await buildTimesheetWorkbook({
      from: "2026-08-26",
      to: "2026-08-28",
      workers: [worker],
      summary: { title: "Resumen", columns: ["a"], rows: [] },
    });
    const sheet = (await readBack(buffer)).getWorksheet("Byron Vega")!;

    // Bloque izquierdo: Total Horas y Pago Hora.
    const labels = sheet.getColumn(2).values as unknown[];
    expect(labels).toContain("Total Horas");
    expect(labels).toContain("Pago Hora");

    // Bloque derecho: monto en E, descripcion en F.
    const right: Record<string, unknown> = {};
    sheet.eachRow((row) => {
      const label = row.getCell(6).value;
      if (typeof label === "string" && label && row.getCell(5).value !== null) {
        right[label] = row.getCell(5).value;
      }
    });
    expect(right["Total Bruto"]).toBe(421.6);
    expect(right["Qso Cmron - 26 Aug"]).toBe(50);
    expect(right["Prestamo - 16 Sep"]).toBe(200);
    expect(right["Pensión 3%"]).toBe(12.65);
    expect(right["Total a Pagar"]).toBe(158.95);

    // Total a pagar resaltado en amarillo y con formato de moneda.
    let totalCell: ExcelJS.Cell | undefined;
    sheet.eachRow((row) => {
      if (row.getCell(6).value === "Total a Pagar") {
        totalCell = row.getCell(5);
      }
    });
    expect((totalCell!.fill as ExcelJS.FillPattern).fgColor?.argb).toBe("FFFFFF00");
    expect(totalCell!.numFmt).toBe('"$" #,##0.00');
  });

  it("con horas extra agrega la columna Overtime Hours y la lista en los totales", async () => {
    const days: TimesheetDay[] = [
      { date: "2026-08-26", trackedMinutes: h(11), breakMinutes: h(1), regularMinutes: h(8), overtimeMinutes: h(2) },
    ];
    const buffer = await buildTimesheetWorkbook({
      from: "2026-08-26",
      to: "2026-08-26",
      workers: [{ name: "Luis Rojas", days }],
      summary: { title: "Resumen", columns: ["a"], rows: [] },
    });
    const sheet = (await readBack(buffer)).getWorksheet("Luis Rojas")!;
    expect(cellText(sheet, 2, 7)).toBe("Overtime Hours");
    expect(sheet.getCell(3, 7).value).toBe(2);
    expect(sheet.getColumn(2).values as unknown[]).toContain("Horas Extra");
  });

  it("varios trabajadores: hoja Resumen primero, una hoja por trabajador y nombres de hoja validos y sin repetir", async () => {
    const buffer = await buildTimesheetWorkbook({
      from: "2026-08-26",
      to: "2026-08-26",
      workers: [
        { name: "Ana", days: [] },
        { name: "Ana", days: [] },
        { name: "Nombre/Con:Simbolos[raros]?" + "x".repeat(40), days: [] },
      ],
      summary: { title: "Resumen", columns: ["Trabajador"], rows: [["Ana"]] },
      extraSheets: [{ title: "Detalle de marcaciones", columns: ["x"], rows: [["y"]] }],
    });
    const names = (await readBack(buffer)).worksheets.map((sheet) => sheet.name);
    expect(names[0]).toBe("Resumen");
    expect(names[1]).toBe("Ana");
    expect(names[2]).toBe("Ana 2");
    expect(names[3]).not.toMatch(/[[\]:*?/\\]/);
    expect(names[3].length).toBeLessThanOrEqual(31);
    expect(names[names.length - 1]).toBe("Detalle de marcaciones");
  });
});
