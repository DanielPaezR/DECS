import { PayrollStatus, Role, SalaryAdjustmentType } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { arubaDateKey, arubaDayRangeUtc } from "../../utils/geo";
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

export interface PayrollCalculation {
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
  // Monto sobre el que se calcularon Pension/AOV/AZV (0 si no aplican a este trabajador).
  deductionBase: number;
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
    select: {
      id: true,
      name: true,
      hourlyRate: true,
      overtimeHourlyRate: true,
      applyInsuranceDeductions: true,
      deductionsIncludeOvertime: true,
    },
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

  // Seguros/pension con las tasas vigentes hoy. Por defecto la base son solo
  // las horas normales (legalmente van con las extra tambien, pero el dueno
  // prefiere no sumarlas para no recargar las deducciones); por trabajador se
  // puede incluir las extra, o no aplicar deducciones (no establecido
  // legalmente en Aruba). El neto siempre parte del bruto completo.
  const gross = normalPay + overtimePay;
  const deductionBase = !user.applyInsuranceDeductions
    ? 0
    : user.deductionsIncludeOvertime
      ? gross
      : normalPay;
  const pensionDeduction = round2((deductionBase * Number(settings.pensionRatePct)) / 100);
  const aovDeduction = round2((deductionBase * Number(settings.aovRatePct)) / 100);
  const azvDeduction = round2((deductionBase * Number(settings.azvRatePct)) / 100);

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
    deductionBase: round2(deductionBase),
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
    where: { isActive: true, role: { not: Role.GERENTE }, ...(query.userId ? { id: query.userId } : {}) },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  return Promise.all(
    workers.map((worker) =>
      computePayroll({ userId: worker.id, periodStart: query.from, periodEnd: query.to }, { forExport: true, settings }),
    ),
  );
}

export interface AdjustmentExportRow {
  userId: string;
  userName: string;
  date: string;
  type: string;
  reason: string;
  amount: number;
}

/** Adelantos y descuentos (deudas, compras al jefe...) de los trabajadores
 * activos con fecha dentro del periodo -- se listan uno por uno en el Excel
 * para que a fin de mes se vea de donde sale cada resta. */
export async function getAdjustmentExportRows(query: ExportPayrollQuery): Promise<AdjustmentExportRow[]> {
  const adjustments = await prisma.salaryAdjustment.findMany({
    where: {
      effectiveDate: { gte: arubaDayRangeUtc(query.from).start, lt: arubaDayRangeUtc(query.to).end },
      user: { isActive: true, role: { not: Role.GERENTE }, ...(query.userId ? { id: query.userId } : {}) },
    },
    include: { user: { select: { name: true } } },
    orderBy: { effectiveDate: "asc" },
  });
  return adjustments
    .map((adjustment) => ({
      userId: adjustment.userId,
      userName: adjustment.user.name,
      date: arubaDateKey(adjustment.effectiveDate),
      type: adjustment.type,
      reason: adjustment.reason,
      amount: Number(adjustment.amount),
    }))
    .sort((a, b) => a.userName.localeCompare(b.userName) || a.date.localeCompare(b.date));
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
