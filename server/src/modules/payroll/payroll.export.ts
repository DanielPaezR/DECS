import { renderReportXlsx, type ReportDocument } from "../reports/reportDocument";
import { getAdjustmentExportRows, getPayrollExportRows } from "./payroll.service";
import type { ExportPayrollQuery } from "./payroll.validators";

// Plano a proposito (numeros con punto decimal, sin simbolo de moneda): el
// Excel se usa para sacar cuentas y pasarselo al contador, asi que se evita
// formatear con locale ("1.234,50") que Excel no reconoceria como numero.
function money(value: number): string {
  return value.toFixed(2);
}

function hours(minutes: number): string {
  return (minutes / 60).toFixed(2);
}

export async function generatePayrollExport(query: ExportPayrollQuery) {
  const [rows, adjustmentRows] = await Promise.all([getPayrollExportRows(query), getAdjustmentExportRows(query)]);

  const doc: ReportDocument = {
    title: `Horas y pago ${query.from} al ${query.to}`,
    subtitle: "Horas trabajadas y pago estimado por trabajador, con deducciones de Pensión, AOV y AZV.",
    generatedAt: new Date(),
    summary: [
      { label: "Período", value: `${query.from} al ${query.to}` },
      { label: "Trabajadores", value: String(rows.length) },
      { label: "Total neto a pagar", value: money(rows.reduce((sum, row) => sum + row.netPay, 0)) },
    ],
    sections: [
      {
        title: "Horas y pago",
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
          money(row.normalPay),
          money(row.overtimePay),
          money(row.normalPay + row.overtimePay),
          money(row.deductionBase),
          money(row.pensionDeduction),
          money(row.aovDeduction),
          money(row.azvDeduction),
          money(row.totalAdvances),
          money(row.totalDeductions),
          money(row.netPay),
          row.rateMissing ? "Sin tarifa configurada" : "",
        ]),
      },
      {
        title: "Adelantos y descuentos",
        columns: ["Trabajador", "Fecha", "Tipo", "Motivo", "Monto"],
        rows: adjustmentRows.map((row) => [
          row.userName,
          row.date,
          row.type === "ADELANTO" ? "Adelanto" : "Descuento",
          row.reason,
          money(row.amount),
        ]),
      },
    ],
  };

  return {
    buffer: await renderReportXlsx(doc),
    filename: `horas-y-pago-${query.from}-al-${query.to}${query.userId ? "-trabajador" : ""}.xlsx`,
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
}
