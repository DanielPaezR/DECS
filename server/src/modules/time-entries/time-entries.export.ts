import { PunchType } from "@prisma/client";
import { arubaDayRangeUtc } from "../../utils/geo";
import { buildTimesheetWorkbook, type SimpleSheet, type TimesheetDay } from "../reports/timesheetWorkbook";
import { getSummary, PUNCHING_ROLES, type DaySummary } from "./time-entries.service";
import type { ExportHoursQuery } from "./time-entries.validators";

const TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Aruba",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatTime(date: Date | undefined): string {
  return date ? TIME_FORMATTER.format(date) : "—";
}

// Numeros planos (punto decimal): el Excel se usa para sacar cuentas.
function hours(minutes: number): string {
  return (minutes / 60).toFixed(2);
}

/** Filas del informe de horas, ya como texto: una por trabajador (resumen) y
 * una por trabajador y dia (detalle). Separado del armado del .xlsx para
 * poder probarlo sin abrir el archivo. */
export async function getHoursReportData(query: ExportHoursQuery) {
  const buckets = await getSummary({
    from: arubaDayRangeUtc(query.from).start,
    to: arubaDayRangeUtc(query.to).end,
    userId: query.userId,
    roles: PUNCHING_ROLES,
  });
  buckets.sort((a, b) => a.user.name.localeCompare(b.user.name));

  const summaryRows: string[][] = [];
  const detailRows: string[][] = [];

  for (const bucket of buckets) {
    summaryRows.push([
      bucket.user.name,
      hours(bucket.normalMinutes),
      hours(bucket.overtimeMinutes),
      hours(bucket.totalMinutes),
      String(bucket.byDay.filter((day) => day.totalMinutes > 0).length),
    ]);

    for (const day of bucket.byDay) {
      const first = (type: PunchType) => day.entries.find((entry) => entry.type === type);
      const last = (type: PunchType) => [...day.entries].reverse().find((entry) => entry.type === type);
      detailRows.push([
        bucket.user.name,
        day.date,
        formatTime(first(PunchType.ENTRADA)?.timestamp),
        formatTime(first(PunchType.ALMUERZO_INICIO)?.timestamp),
        formatTime(last(PunchType.ALMUERZO_FIN)?.timestamp),
        formatTime(last(PunchType.SALIDA)?.timestamp),
        hours(day.normalMinutes),
        hours(day.overtimeMinutes),
        hours(day.totalMinutes),
        day.entries.some((entry) => entry.editedById) ? "Sí" : "",
      ]);
    }
  }

  return { summaryRows, detailRows };
}

/** Dias de la hoja de horas: registradas (trabajado + descanso), descanso sin
 * pago, y la parte regular/extra de lo trabajado. */
export function toTimesheetDays(byDay: DaySummary[]): TimesheetDay[] {
  return byDay.map((day) => ({
    date: day.date,
    trackedMinutes: day.totalMinutes + day.lunchMinutes,
    breakMinutes: day.lunchMinutes,
    regularMinutes: day.normalMinutes,
    overtimeMinutes: day.overtimeMinutes,
  }));
}

export async function generateHoursExport(query: ExportHoursQuery) {
  const { summaryRows, detailRows } = await getHoursReportData(query);
  const buckets = await getSummary({
    from: arubaDayRangeUtc(query.from).start,
    to: arubaDayRangeUtc(query.to).end,
    userId: query.userId,
    roles: PUNCHING_ROLES,
  });
  buckets.sort((a, b) => a.user.name.localeCompare(b.user.name));

  const summary: SimpleSheet = {
    title: "Resumen",
    columns: ["Trabajador", "Horas regulares", "Horas extra", "Total horas", "Días trabajados"],
    rows: summaryRows.map((row) => [row[0], Number(row[1]), Number(row[2]), Number(row[3]), Number(row[4])]),
  };
  const detail: SimpleSheet = {
    title: "Detalle de marcaciones",
    columns: [
      "Trabajador",
      "Fecha",
      "Entrada",
      "Inicio almuerzo",
      "Fin almuerzo",
      "Salida",
      "Horas normales",
      "Horas extra",
      "Total horas",
      "Editada",
    ],
    rows: detailRows,
  };

  return {
    buffer: await buildTimesheetWorkbook({
      from: query.from,
      to: query.to,
      workers: buckets.map((bucket) => ({ name: bucket.user.name, days: toTimesheetDays(bucket.byDay) })),
      summary,
      extraSheets: [detail],
    }),
    filename: `horas-${query.from}-al-${query.to}${query.userId ? "-trabajador" : ""}.xlsx`,
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
}
