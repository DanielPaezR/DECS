import { prisma } from "../../config/prisma";
import { arubaDayRangeUtc } from "../../utils/geo";
import {
  buildTimesheetWorkbook,
  formatDayMonth,
  type SimpleSheet,
  type TimesheetPayLine,
} from "../reports/timesheetWorkbook";
import { getSettings } from "../settings/settings.service";
import { toTimesheetDays } from "../time-entries/time-entries.export";
import { getSummary, PUNCHING_ROLES } from "../time-entries/time-entries.service";
import { getAdjustmentExportRows, getPayrollExportRows } from "./payroll.service";
import type { ExportPayrollQuery } from "./payroll.validators";

// Numeros planos (punto decimal, sin simbolo): el Excel se usa para sacar
// cuentas y pasarselo al contador.
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function hours(minutes: number): number {
  return round2(minutes / 60);
}

/** "3" en vez de "3.00" para el nombre de la deduccion. */
function pct(rate: unknown): string {
  return String(Number(rate));
}

export async function generatePayrollExport(query: ExportPayrollQuery) {
  const settings = await getSettings();
  const [rows, adjustmentRows, buckets] = await Promise.all([
    getPayrollExportRows(query),
    getAdjustmentExportRows(query),
    getSummary({
      from: arubaDayRangeUtc(query.from).start,
      to: arubaDayRangeUtc(query.to).end,
      userId: query.userId,
      roles: PUNCHING_ROLES,
    }),
  ]);
  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.userId) } },
    select: { id: true, hourlyRate: true, overtimeHourlyRate: true },
  });
  const rateByUser = new Map(users.map((user) => [user.id, user]));
  const bucketByUser = new Map(buckets.map((bucket) => [bucket.user.id, bucket]));

  const workers = rows.map((row) => {
    const rates = rateByUser.get(row.userId);
    // Descuentos: primero lo que cargo el administrador (adelantos, deudas,
    // compras), con su fecha, y despues Pension / AOV / AZV si aplican.
    const deductions: TimesheetPayLine[] = adjustmentRows
      .filter((adjustment) => adjustment.userId === row.userId)
      .map((adjustment) => ({ label: `${adjustment.reason} - ${formatDayMonth(adjustment.date)}`, amount: adjustment.amount }));
    if (row.pensionDeduction > 0) {
      deductions.push({ label: `Pensión ${pct(settings.pensionRatePct)}%`, amount: row.pensionDeduction });
    }
    if (row.aovDeduction > 0) {
      deductions.push({ label: `AOV ${pct(settings.aovRatePct)}%`, amount: row.aovDeduction });
    }
    if (row.azvDeduction > 0) {
      deductions.push({ label: `AZV ${pct(settings.azvRatePct)}%`, amount: row.azvDeduction });
    }
    return {
      name: row.user.name,
      days: toTimesheetDays(bucketByUser.get(row.userId)?.byDay ?? []),
      pay: {
        hourlyRate: rates?.hourlyRate == null ? null : Number(rates.hourlyRate),
        overtimeHourlyRate: rates?.overtimeHourlyRate == null ? null : Number(rates.overtimeHourlyRate),
        grossPay: round2(row.normalPay + row.overtimePay),
        deductions,
        netPay: row.netPay,
        rateMissing: row.rateMissing,
      },
    };
  });

  // Hoja "Resumen" (para el contador): una fila por trabajador con todo el calculo.
  const summary: SimpleSheet = {
    title: "Resumen",
    columns: [
      "Trabajador",
      "Horas normales",
      "Horas extra",
      "Pago normal",
      "Pago extra",
      "Bruto",
      "Base deducciones",
      "Pensión",
      "AOV",
      "AZV",
      "Adelantos",
      "Otros descuentos",
      "Neto",
      "Nota",
    ],
    rows: rows.map((row) => [
      row.user.name,
      hours(row.normalMinutes),
      hours(row.overtimeMinutes),
      row.normalPay,
      row.overtimePay,
      round2(row.normalPay + row.overtimePay),
      row.deductionBase,
      row.pensionDeduction,
      row.aovDeduction,
      row.azvDeduction,
      row.totalAdvances,
      row.totalDeductions,
      row.netPay,
      row.rateMissing ? "Sin tarifa configurada" : "",
    ]),
  };

  return {
    buffer: await buildTimesheetWorkbook({ from: query.from, to: query.to, workers, summary }),
    filename: `horas-y-pago-${query.from}-al-${query.to}${query.userId ? "-trabajador" : ""}.xlsx`,
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
}
