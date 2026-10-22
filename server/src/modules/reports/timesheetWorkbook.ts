import ExcelJS from "exceljs";

/**
 * Hoja de horas individual ("Individual RAW TIMESHEET"): una hoja por
 * trabajador con TODOS los dias del periodo (los sin trabajo en rojo), las
 * horas registradas, el descanso sin pago y las horas regulares, y -- cuando
 * se pide con pago -- el bloque de total bruto, descuentos y total a pagar.
 */

export interface TimesheetDay {
  /** YYYY-MM-DD */
  date: string;
  trackedMinutes: number;
  breakMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
}

export interface TimesheetPayLine {
  label: string;
  amount: number;
}

export interface TimesheetPay {
  hourlyRate: number | null;
  overtimeHourlyRate: number | null;
  grossPay: number;
  deductions: TimesheetPayLine[];
  netPay: number;
  rateMissing: boolean;
}

export interface TimesheetWorker {
  name: string;
  days: TimesheetDay[];
  pay?: TimesheetPay;
}

export interface SimpleSheet {
  title: string;
  columns: string[];
  rows: (string | number)[][];
}

export interface TimesheetWorkbookInput {
  /** YYYY-MM-DD */
  from: string;
  to: string;
  workers: TimesheetWorker[];
  /** Hoja inicial con el resumen de todos (el contador la usa). */
  summary: SimpleSheet;
  /** Hojas de apoyo al final (ej. el detalle de marcaciones). */
  extraSheets?: SimpleSheet[];
}

const TITLE_FILL = "FFFBE9B7";
const HIGHLIGHT_FILL = "FFFFFF00";
const RED = "FFFF0000";
const BORDER_COLOR = "FFBFBFBF";
const MONEY_FORMAT = '"$" #,##0.00';
const HOURS_FORMAT = "0.00";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseKey(key: string): { year: number; month: number; day: number } {
  const [year, month, day] = key.split("-").map(Number);
  return { year, month, day };
}

function dateCell(key: string): Date {
  const { year, month, day } = parseKey(key);
  return new Date(Date.UTC(year, month - 1, day));
}

function weekdayName(key: string): string {
  return dateCell(key).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

/** "9/25/2026" */
export function formatUsDate(key: string): string {
  const { year, month, day } = parseKey(key);
  return `${month}/${day}/${year}`;
}

/** "26 Aug" -- para la descripcion de cada descuento. */
export function formatDayMonth(key: string): string {
  const { month, day } = parseKey(key);
  return `${day} ${MONTHS_SHORT[month - 1]}`;
}

/** Todos los dias de [from, to] (YYYY-MM-DD, ambos incluidos). */
export function eachDateKey(from: string, to: string): string[] {
  const keys: string[] = [];
  const end = dateCell(to).getTime();
  for (let time = dateCell(from).getTime(); time <= end; time += 24 * 60 * 60 * 1000) {
    keys.push(new Date(time).toISOString().slice(0, 10));
  }
  return keys;
}

function hours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/** Nombre de hoja valido en Excel (max 31, sin []:*?/\) y sin repetir. */
function uniqueSheetName(wanted: string, used: Set<string>): string {
  const base = wanted.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Hoja";
  let name = base;
  let counter = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` ${counter}`;
    name = base.slice(0, 31 - suffix.length) + suffix;
    counter += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

function styleSimpleSheet(sheet: ExcelJS.Worksheet, data: SimpleSheet): void {
  const header = sheet.addRow(data.columns);
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TITLE_FILL } };
    cell.border = { bottom: { style: "thin", color: { argb: BORDER_COLOR } } };
  });
  for (const row of data.rows) {
    sheet.addRow(row);
  }
  sheet.columns.forEach((column, index) => {
    const longest = Math.max(data.columns[index]?.length ?? 10, ...data.rows.map((row) => String(row[index] ?? "").length));
    column.width = Math.min(Math.max(12, longest + 2), 48);
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

function addWorkerSheet(workbook: ExcelJS.Workbook, worker: TimesheetWorker, sheetName: string, input: TimesheetWorkbookInput): void {
  const sheet = workbook.addWorksheet(sheetName, { views: [{ showGridLines: false }] });
  const hasOvertime = worker.days.some((day) => day.overtimeMinutes > 0);
  const lastColumn = hasOvertime ? 7 : 6;

  sheet.columns = [
    { width: 13 },
    { width: 13 },
    { width: 24 },
    { width: 15 },
    { width: 17 },
    { width: 15 },
    { width: 16 },
  ];

  // --- Titulo ---
  sheet.mergeCells(1, 1, 1, lastColumn);
  const title = sheet.getCell(1, 1);
  title.value = `Custom period (${formatUsDate(input.from)} - ${formatUsDate(input.to)}) - Individual RAW TIMESHEET`;
  title.font = { bold: true };
  title.alignment = { horizontal: "center", vertical: "middle" };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TITLE_FILL } };
  sheet.getRow(1).height = 24;

  // --- Encabezados ---
  const headers = ["Date", "Day", "Full Name", "Tracked Hours", "Break Hours (unpaid)", "Regular Hours"];
  if (hasOvertime) {
    headers.push("Overtime Hours");
  }
  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true };
  headerRow.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  headerRow.height = 32;
  headerRow.eachCell((cell) => {
    cell.border = {
      top: { style: "thin", color: { argb: BORDER_COLOR } },
      bottom: { style: "thin", color: { argb: BORDER_COLOR } },
      left: { style: "thin", color: { argb: BORDER_COLOR } },
      right: { style: "thin", color: { argb: BORDER_COLOR } },
    };
  });

  // --- Un renglon por dia del periodo ---
  const byDate = new Map(worker.days.map((day) => [day.date, day]));
  for (const key of eachDateKey(input.from, input.to)) {
    const day = byDate.get(key);
    const values: (string | number | Date)[] = [
      dateCell(key),
      weekdayName(key),
      worker.name,
      hours(day?.trackedMinutes ?? 0),
      hours(day?.breakMinutes ?? 0),
      hours(day?.regularMinutes ?? 0),
    ];
    if (hasOvertime) {
      values.push(hours(day?.overtimeMinutes ?? 0));
    }
    const row = sheet.addRow(values);
    row.getCell(1).numFmt = "m/d/yyyy";
    row.getCell(1).alignment = { horizontal: "center" };
    for (let column = 4; column <= lastColumn; column += 1) {
      row.getCell(column).numFmt = HOURS_FORMAT;
      row.getCell(column).alignment = { horizontal: "right" };
    }
    // Dia sin trabajo: toda la fila en rojo, como en la hoja original.
    if (!day || (day.trackedMinutes === 0 && day.breakMinutes === 0)) {
      row.font = { color: { argb: RED } };
    }
  }

  // --- Totales y pago ---
  const totalRegular = hours(worker.days.reduce((sum, day) => sum + day.regularMinutes, 0));
  const totalOvertime = hours(worker.days.reduce((sum, day) => sum + day.overtimeMinutes, 0));
  sheet.addRow([]);
  const startRow = sheet.rowCount + 1;

  const left: Array<{ label: string; value: number; highlight?: boolean; money?: boolean }> = [
    { label: "Total Horas", value: totalRegular, highlight: true },
  ];
  if (totalOvertime > 0) {
    left.push({ label: "Horas Extra", value: totalOvertime });
  }
  if (worker.pay) {
    if (worker.pay.hourlyRate !== null) {
      left.push({ label: "Pago Hora", value: worker.pay.hourlyRate, money: false });
    }
    if (totalOvertime > 0 && worker.pay.overtimeHourlyRate !== null) {
      left.push({ label: "Pago Hora Extra", value: worker.pay.overtimeHourlyRate, money: false });
    }
  }
  left.forEach((entry, index) => {
    const label = sheet.getCell(startRow + index, 2);
    label.value = entry.label;
    label.font = { bold: true };
    const value = sheet.getCell(startRow + index, 3);
    value.value = entry.value;
    value.numFmt = HOURS_FORMAT;
    value.alignment = { horizontal: "right" };
    if (entry.highlight) {
      value.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HIGHLIGHT_FILL } };
    }
  });

  if (worker.pay) {
    // Bloque de la derecha: monto en la columna E y descripcion en la F.
    const right: Array<{ label: string; amount: number; bold?: boolean; highlight?: boolean; gapBefore?: boolean }> = [
      { label: "Total Bruto", amount: worker.pay.grossPay, bold: true },
      ...worker.pay.deductions.map((line) => ({ label: line.label, amount: line.amount })),
      { label: "Total a Pagar", amount: worker.pay.netPay, bold: true, highlight: true, gapBefore: true },
    ];
    let rowIndex = startRow;
    for (const entry of right) {
      if (entry.gapBefore) {
        rowIndex += 1;
      }
      const amount = sheet.getCell(rowIndex, 5);
      amount.value = entry.amount;
      amount.numFmt = MONEY_FORMAT;
      amount.alignment = { horizontal: "right" };
      if (entry.highlight) {
        amount.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HIGHLIGHT_FILL } };
        amount.font = { bold: true };
      }
      const label = sheet.getCell(rowIndex, 6);
      label.value = entry.label;
      label.font = { bold: Boolean(entry.bold) };
      rowIndex += 1;
    }
    if (worker.pay.rateMissing) {
      const note = sheet.getCell(rowIndex + 1, 5);
      note.value = "Sin tarifa configurada: el pago no es definitivo";
      note.font = { italic: true, color: { argb: RED } };
    }
  }
}

export async function buildTimesheetWorkbook(input: TimesheetWorkbookInput): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  const used = new Set<string>();

  if (input.workers.length !== 1) {
    const summarySheet = workbook.addWorksheet(uniqueSheetName("Resumen", used));
    styleSimpleSheet(summarySheet, input.summary);
  }

  for (const worker of input.workers) {
    addWorkerSheet(workbook, worker, uniqueSheetName(worker.name, used), input);
  }

  for (const extra of input.extraSheets ?? []) {
    const sheet = workbook.addWorksheet(uniqueSheetName(extra.title, used));
    styleSimpleSheet(sheet, extra);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
