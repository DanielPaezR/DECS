import { PayrollStatus, Role, SalaryAdjustmentType } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { arubaDayRangeUtc } from "../../utils/geo";
import { getSettings } from "../settings/settings.service";
import * as timeEntriesService from "../time-entries/time-entries.service";
import type {
  ExportPayrollQuery,
  GeneratePayrollInput,
  ListPayrollQuery,
  PreviewPayrollQuery,
} from "./payroll.validators";

const payrollRunInclude = {
  user: { select: { id: true, name: true } },
  generatedBy: { select: { id: true, name: true } },
} as const;

interface PayrollPeriodInput {
  userId: string;
  periodStart: string;
  periodEnd: string;
}

interface PayrollCalculation {
  userId: string;
  user: { id: string; name: string };
  periodStart: Date;
  periodEnd: Date;
  normalMinutes: number;
  overtimeMinutes: number;
  normalPay: number;
  overtimePay: number;
  totalAdvances: number;
  totalDeductions: number;
  pensionDeduction: number;
  aovDeduction: number;
  azvDeduction: number;
  netPay: number;
  /** Solo puede ser true en modo export: trabajador sin tarifa cargada (se lista con pago 0 en vez de romper todo el Excel). */
  rateMissing: boolean;
}

interface ComputeOptions {
  /** Settings ya leidos -- el export los lee una vez antes de calcular a todos en paralelo (ver getPayrollExportRows). */
  settings?: Awaited<ReturnType<typeof getSettings>>;
  /** Export: solo lectura del periodo pedido -- ignora el bloqueo de "ya pagado" y las tarifas faltantes. */
  forExport?: boolean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Combina horas trabajadas (reusando timeEntriesService.getSummary sobre el
 * rango [periodStart, periodEnd) exclusivo) + tarifas de User +
 * SalaryAdjustment del mismo rango. Compartido por previewPayroll (solo
 * lectura) y generatePayroll (persiste el resultado) — el preview tiene que
 * dar exactamente los mismos numeros que terminan guardados, incluidas las
 * mismas validaciones/errores (tarifa faltante, periodo ya pagado), para que
 * quien revisa el preview no se lleve una sorpresa distinta al confirmar.
 */
async function computePayroll(input: PayrollPeriodInput, options: ComputeOptions = {}): Promise<PayrollCalculation> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, name: true, hourlyRate: true, overtimeHourlyRate: true },
  });
  if (!user) {
    throw ApiError.notFound(ErrorCode.USER_NOT_FOUND, "Usuario no encontrado");
  }
  if (user.hourlyRate === null && !options.forExport) {
    throw ApiError.badRequest(
      ErrorCode.HOURLY_RATE_NOT_SET,
      "Este trabajador no tiene un precio por hora configurado — no se puede liquidar sin tarifa",
    );
  }

  // periodStart/periodEnd se guardan (si se genera) como el dia calendario
  // elegido (ambos inclusive); queryEnd es solo para las consultas de este
  // rango, nunca se persiste (ver comentario del modelo PayrollRun en
  // schema.prisma).
  const periodStart = arubaDayRangeUtc(input.periodStart).start;
  const periodEnd = arubaDayRangeUtc(input.periodEnd).start;
  const queryEnd = arubaDayRangeUtc(input.periodEnd).end;

  const alreadyPaid = options.forExport
    ? null
    : await prisma.payrollRun.findFirst({
        where: { userId: input.userId, periodStart, periodEnd, status: PayrollStatus.PAGADA },
        select: { id: true },
      });
  if (alreadyPaid) {
    throw ApiError.conflict(
      ErrorCode.PAYROLL_PERIOD_ALREADY_PAID,
      "Ya existe una liquidación pagada para este trabajador en este período exacto",
    );
  }

  const [settings, summaryBuckets, adjustments] = await Promise.all([
    options.settings ?? getSettings(),
    timeEntriesService.getSummary({ userId: input.userId, from: periodStart, to: queryEnd }),
    prisma.salaryAdjustment.findMany({
      where: { userId: input.userId, effectiveDate: { gte: periodStart, lt: queryEnd } },
    }),
  ]);

  const bucket = summaryBuckets[0];
  const normalMinutes = bucket?.normalMinutes ?? 0;
  const overtimeMinutes = bucket?.overtimeMinutes ?? 0;

  if (overtimeMinutes > 0 && user.overtimeHourlyRate === null && !options.forExport) {
    throw ApiError.badRequest(
      ErrorCode.OVERTIME_RATE_NOT_SET,
      "Este trabajador tiene horas extra en el período pero no tiene un precio por hora extra configurado",
    );
  }

  const normalPay = round2(user.hourlyRate === null ? 0 : (normalMinutes / 60) * Number(user.hourlyRate));
  const overtimePay = round2(user.overtimeHourlyRate ? (overtimeMinutes / 60) * Number(user.overtimeHourlyRate) : 0);

  const totalAdvances = round2(
    adjustments
      .filter((adjustment) => adjustment.type === SalaryAdjustmentType.ADELANTO)
      .reduce((sum, adjustment) => sum + Number(adjustment.amount), 0),
  );
  const totalDeductions = round2(
    adjustments
      .filter((adjustment) => adjustment.type === SalaryAdjustmentType.DESCUENTO)
      .reduce((sum, adjustment) => sum + Number(adjustment.amount), 0),
  );

  // Seguros/pension: % del bruto (normal + extra) con las tasas vigentes hoy.
  const gross = normalPay + overtimePay;
  const pensionDeduction = round2((gross * Number(settings.pensionRatePct)) / 100);
  const aovDeduction = round2((gross * Number(settings.aovRatePct)) / 100);
  const azvDeduction = round2((gross * Number(settings.azvRatePct)) / 100);

  const netPay = round2(
    gross - totalAdvances - totalDeductions - pensionDeduction - aovDeduction - azvDeduction,
  );

  return {
    userId: input.userId,
    user: { id: user.id, name: user.name },
    periodStart,
    periodEnd,
    normalMinutes,
    overtimeMinutes,
    normalPay,
    overtimePay,
    totalAdvances,
    totalDeductions,
    pensionDeduction,
    aovDeduction,
    azvDeduction,
    netPay,
    rateMissing: user.hourlyRate === null || (overtimeMinutes > 0 && user.overtimeHourlyRate === null),
  };
}

/** Solo lectura: mismo calculo que generatePayroll, nunca crea un PayrollRun. */
export async function previewPayroll(query: PreviewPayrollQuery): Promise<PayrollCalculation> {
  return computePayroll(query);
}

export async function generatePayroll(generatedById: string, input: GeneratePayrollInput) {
  const calculation = await computePayroll(input);

  return prisma.payrollRun.create({
    data: {
      userId: calculation.userId,
      periodStart: calculation.periodStart,
      periodEnd: calculation.periodEnd,
      normalMinutes: calculation.normalMinutes,
      overtimeMinutes: calculation.overtimeMinutes,
      normalPay: calculation.normalPay,
      overtimePay: calculation.overtimePay,
      totalAdvances: calculation.totalAdvances,
      totalDeductions: calculation.totalDeductions,
      pensionDeduction: calculation.pensionDeduction,
      aovDeduction: calculation.aovDeduction,
      azvDeduction: calculation.azvDeduction,
      netPay: calculation.netPay,
      generatedById,
    },
    include: payrollRunInclude,
  });
}

/**
 * Una fila por trabajador activo que marca horario (todos menos GERENTE) para
 * el rango pedido, con las tasas actuales -- alimenta el Excel de horas y
 * pago. No persiste nada.
 */
export async function getPayrollExportRows(query: ExportPayrollQuery): Promise<PayrollCalculation[]> {
  // Una sola lectura (y creacion, si la fila singleton todavia no existe)
  // ANTES del Promise.all: varios getSettings() concurrentes sobre una tabla
  // vacia chocaban en el upsert (Unique constraint failed on id).
  const settings = await getSettings();
  const workers = await prisma.user.findMany({
    where: { isActive: true, role: { not: Role.GERENTE } },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  return Promise.all(
    workers.map((worker) =>
      computePayroll({ userId: worker.id, periodStart: query.from, periodEnd: query.to }, { forExport: true, settings }),
    ),
  );
}

export async function listPayroll(query: ListPayrollQuery) {
  const periodStartFilter: { gte?: Date; lte?: Date } = {};
  if (query.from) {
    periodStartFilter.gte = arubaDayRangeUtc(query.from).start;
  }
  if (query.to) {
    periodStartFilter.lte = arubaDayRangeUtc(query.to).start;
  }

  return prisma.payrollRun.findMany({
    where: {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(Object.keys(periodStartFilter).length > 0 ? { periodStart: periodStartFilter } : {}),
    },
    include: payrollRunInclude,
    orderBy: { periodStart: "desc" },
  });
}

export async function markPayrollPaid(id: string) {
  const run = await prisma.payrollRun.findUnique({
    where: { id },
    select: { id: true, status: true, userId: true, periodStart: true, periodEnd: true },
  });
  if (!run) {
    throw ApiError.notFound(ErrorCode.PAYROLL_RUN_NOT_FOUND, "Liquidación no encontrada");
  }
  if (run.status === PayrollStatus.PAGADA) {
    throw ApiError.conflict(ErrorCode.PAYROLL_RUN_ALREADY_PAID, "Esta liquidación ya está marcada como pagada");
  }

  // Puede existir mas de una corrida BORRADOR para el mismo (userId,
  // periodStart, periodEnd) -- se permite regenerar libremente mientras no
  // este pagada (ver comentario de PayrollStatus en schema.prisma) -- pero
  // solo UNA de esas corridas hermanas puede llegar a PAGADA. Sin este
  // chequeo, dos corridas BORRADOR del mismo periodo podian marcarse pagadas
  // una despues de la otra sin ningun error: doble pago real. El indice
  // unico parcial (migracion add_payroll_run_paid_period_unique_index)
  // cierra el caso de carrera; esto da un error legible en el caso
  // secuencial, mas comun.
  const paidSibling = await prisma.payrollRun.findFirst({
    where: {
      userId: run.userId,
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      status: PayrollStatus.PAGADA,
    },
    select: { id: true },
  });
  if (paidSibling) {
    throw ApiError.conflict(
      ErrorCode.PAYROLL_PERIOD_ALREADY_PAID,
      "Ya existe una liquidación pagada para este trabajador en este período exacto",
    );
  }

  return prisma.payrollRun.update({
    where: { id },
    data: { status: PayrollStatus.PAGADA, paidAt: new Date() },
    include: payrollRunInclude,
  });
}
