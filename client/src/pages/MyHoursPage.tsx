import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clock, Coffee, Zap } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { ShiftPunchCard } from "../components/ShiftPunchCard";
import { useShiftPunch } from "../hooks/useShiftPunch";
import { formatHoursFromMinutes } from "../utils/formatHours";
import type { UserDaySummary } from "../types/timeEntry";

interface PeriodHoursCardProps {
  title: string;
  normalLabel: string;
  overtimeLabel: string;
  normalMinutes: number;
  overtimeMinutes: number;
}

/** Una seccion de horas normales/extra para un periodo (hoy/semana/mes) --
 * a proposito NO incluye nada de plata (eso es solo para admin/gerente, ver
 * PayrollPage): un trabajador de campo con poca familiaridad tecnologica
 * solo necesita ver cuanto trabajo, no montos que no puede cambiar ni le
 * sirven para nada aca. */
function PeriodHoursCard({ title, normalLabel, overtimeLabel, normalMinutes, overtimeMinutes }: PeriodHoursCardProps) {
  return (
    <section className="hours-period">
      <h2 className="section-label">{title}</h2>
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-card__icon stat-card__icon--neutral">
            <Clock size={20} aria-hidden="true" />
          </div>
          <span className="stat-card__label">{normalLabel}</span>
          <span className="stat-card__value">{formatHoursFromMinutes(normalMinutes)}</span>
        </div>
        <div className="stat-card">
          <div className="stat-card__icon stat-card__icon--alert">
            <Zap size={20} aria-hidden="true" />
          </div>
          <span className="stat-card__label">{overtimeLabel}</span>
          <span className="stat-card__value">{formatHoursFromMinutes(overtimeMinutes)}</span>
        </div>
      </div>
    </section>
  );
}

/** Los totales del servidor (los mismos de la nomina) cuentan solo jornadas
 * cerradas; para "Esta semana"/"Este mes" se suma lo que lleva la jornada de
 * hoy, igual que "Hoy" -- si no, mientras alguien trabaja la semana y el mes
 * se ven por debajo de lo que va del dia. */
function withLiveMinutes(bucket: UserDaySummary | undefined): Pick<UserDaySummary, "normalMinutes" | "overtimeMinutes"> {
  if (!bucket) {
    return { normalMinutes: 0, overtimeMinutes: 0 };
  }
  const liveTotal = bucket.byDay.reduce((sum, day) => sum + (day.liveMinutes ?? 0), 0);
  const liveOvertime = bucket.byDay.reduce((sum, day) => sum + (day.liveOvertimeMinutes ?? 0), 0);
  return {
    normalMinutes: bucket.normalMinutes + (liveTotal - liveOvertime),
    overtimeMinutes: bucket.overtimeMinutes + liveOvertime,
  };
}

export function MyHoursPage() {
  const { t } = useTranslation(["hours", "common"]);
  const punch = useShiftPunch();

  // Solo se usan normalMinutes/overtimeMinutes de UserDaySummary aca (no hace
  // falta el resto: entries, user, etc.) -- null hasta que loadPeriods termine
  // la primera vez, nunca null despues (ver el fallback a ceros en loadPeriods).
  const [weekSummary, setWeekSummary] = useState<Pick<UserDaySummary, "normalMinutes" | "overtimeMinutes"> | null>(
    null,
  );
  const [monthSummary, setMonthSummary] = useState<Pick<
    UserDaySummary,
    "normalMinutes" | "overtimeMinutes"
  > | null>(null);
  const [periodsError, setPeriodsError] = useState<string | null>(null);

  const loadPeriods = useCallback(async () => {
    try {
      const [weekRes, monthRes] = await Promise.all([
        apiClient.get<{ summary: UserDaySummary[] }>("/time-entries/summary/mine", { params: { period: "week" } }),
        apiClient.get<{ summary: UserDaySummary[] }>("/time-entries/summary/mine", { params: { period: "month" } }),
      ]);
      // getSummary devuelve [] (sin bucket) si el trabajador todavia no tiene
      // NINGUNA marcacion en el periodo -- caso normal para alguien nuevo, no
      // un error. Sin este fallback a ceros, "Esta semana"/"Este mes"
      // desaparecerian del todo en vez de mostrar 0.0h como "Hoy" ya hace.
      setWeekSummary(withLiveMinutes(weekRes.data.summary[0]));
      setMonthSummary(withLiveMinutes(monthRes.data.summary[0]));
      setPeriodsError(null);
    } catch (error) {
      setPeriodsError(translateApiError(t, error));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Se recalcula al marcar (entrada, descanso, salida) y, con la jornada
  // abierta, cada minuto: asi Hoy / Esta semana / Este mes van al dia.
  const lastPunchType = punch.status?.lastPunchType;
  const isShiftOpen = Boolean(punch.status?.openEntradaAt);
  useEffect(() => {
    void loadPeriods();
  }, [loadPeriods, lastPunchType]);

  const { reload } = punch;
  useEffect(() => {
    if (!isShiftOpen) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      void reload();
      void loadPeriods();
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [isShiftOpen, reload, loadPeriods]);

  return (
    <div className="my-hours-page">
      <PageHeader title={t("title", { ns: "hours" })} />

      <ShiftPunchCard punch={punch} />

      {punch.status && (
        <>
          <PeriodHoursCard
            title={t("period.today", { ns: "hours" })}
            normalLabel={t("stats.normal", { ns: "hours" })}
            overtimeLabel={t("stats.overtime", { ns: "hours" })}
            normalMinutes={punch.status.normalMinutes}
            overtimeMinutes={punch.status.overtimeMinutes}
          />
          {punch.status.lunchMinutes > 0 && (
            <p className="hours-lunch-note">
              <Coffee size={16} aria-hidden="true" /> {t("stats.lunchToday", { ns: "hours" })}:{" "}
              {formatHoursFromMinutes(punch.status.lunchMinutes)}
            </p>
          )}

          {periodsError && (
            <p className="form-error" role="alert">
              {periodsError}
            </p>
          )}

          {weekSummary && (
            <PeriodHoursCard
              title={t("period.week", { ns: "hours" })}
              normalLabel={t("stats.normal", { ns: "hours" })}
              overtimeLabel={t("stats.overtime", { ns: "hours" })}
              normalMinutes={weekSummary.normalMinutes}
              overtimeMinutes={weekSummary.overtimeMinutes}
            />
          )}

          {monthSummary && (
            <PeriodHoursCard
              title={t("period.month", { ns: "hours" })}
              normalLabel={t("stats.normal", { ns: "hours" })}
              overtimeLabel={t("stats.overtime", { ns: "hours" })}
              normalMinutes={monthSummary.normalMinutes}
              overtimeMinutes={monthSummary.overtimeMinutes}
            />
          )}
        </>
      )}
    </div>
  );
}
