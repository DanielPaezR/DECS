import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Clock, Coffee, Zap } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { formatHoursFromMinutes } from "../utils/formatHours";
import type { PunchType, TodayTimeStatus, UserDaySummary } from "../types/timeEntry";

type ShiftState = "idle" | "working" | "onBreak";

/** validNextTypes ya es la unica fuente de verdad del estado (isValidPunchSequence
 * en el backend) — esto solo lo traduce a que pantalla mostrar, sin reimplementar
 * ninguna regla de la secuencia. */
function getShiftState(validNextTypes: PunchType[]): ShiftState {
  if (validNextTypes.length === 1 && validNextTypes[0] === "ALMUERZO_FIN") {
    return "onBreak";
  }
  if (validNextTypes.includes("SALIDA")) {
    return "working";
  }
  return "idle";
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function parseMinutesSinceMidnight(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

/** null si el trabajador no tiene horario configurado (no hay nada que
 * mostrar) — distinto de true/false, que si tiene uno cargado. */
function isWithinSchedule(scheduledStartTime: string | null, scheduledEndTime: string | null): boolean | null {
  if (!scheduledStartTime || !scheduledEndTime) {
    return null;
  }
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return nowMinutes >= parseMinutesSinceMidnight(scheduledStartTime) && nowMinutes <= parseMinutesSinceMidnight(scheduledEndTime);
}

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

export function MyHoursPage() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();

  const [status, setStatus] = useState<TodayTimeStatus | null | undefined>(undefined);
  // Solo se usan normalMinutes/overtimeMinutes de UserDaySummary aca (no hace
  // falta el resto: entries, user, etc.) -- null hasta que loadAll termine la
  // primera vez, nunca null despues (ver el fallback a ceros en loadAll).
  const [weekSummary, setWeekSummary] = useState<Pick<UserDaySummary, "normalMinutes" | "overtimeMinutes"> | null>(
    null,
  );
  const [monthSummary, setMonthSummary] = useState<Pick<
    UserDaySummary,
    "normalMinutes" | "overtimeMinutes"
  > | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPunching, setIsPunching] = useState<PunchType | null>(null);
  const [punchError, setPunchError] = useState<string | null>(null);
  // Solo dispara un re-render cada segundo para el cronometro -- el valor en
  // si no se usa, es puramente para "despertar" el calculo de formatElapsed.
  const [, setTick] = useState(0);
  // input[type=file] oculto, disparado por el boton "Iniciar jornada" --
  // capture="environment" abre la camara directo en celulares en vez de la
  // galeria (ver comentario en el input mas abajo).
  const entradaPhotoInputRef = useRef<HTMLInputElement>(null);

  const loadAll = useCallback(async () => {
    try {
      const [todayRes, weekRes, monthRes] = await Promise.all([
        apiClient.get<TodayTimeStatus>("/time-entries/today/mine"),
        apiClient.get<{ summary: UserDaySummary[] }>("/time-entries/summary/mine", { params: { period: "week" } }),
        apiClient.get<{ summary: UserDaySummary[] }>("/time-entries/summary/mine", { params: { period: "month" } }),
      ]);
      setStatus(todayRes.data);
      // getSummary devuelve [] (sin bucket) si el trabajador todavia no tiene
      // NINGUNA marcacion en el periodo -- caso normal para alguien nuevo, no
      // un error. Sin este fallback a ceros, "Esta semana"/"Este mes"
      // desaparecerian del todo en vez de mostrar 0.0h como "Hoy" ya hace.
      setWeekSummary(weekRes.data.summary[0] ?? { normalMinutes: 0, overtimeMinutes: 0 });
      setMonthSummary(monthRes.data.summary[0] ?? { normalMinutes: 0, overtimeMinutes: 0 });
      setLoadError(null);
    } catch (error) {
      setStatus(null);
      setLoadError(translateApiError(t, error));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Cronometro en vivo: re-renderiza cada segundo mientras hay una jornada
  // abierta, sin volver a pedirle nada al servidor (openEntradaAt ya trae la
  // hora exacta, el resto es aritmetica del lado del cliente).
  useEffect(() => {
    if (!status?.openEntradaAt) {
      return;
    }
    const interval = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(interval);
  }, [status?.openEntradaAt]);

  /** Mejor esfuerzo: nunca rechaza. Sin geolocalizacion disponible, permiso
   * denegado, o timeout, resuelve null -- la ubicacion no bloquea marcar
   * (solo la foto es obligatoria), mismo criterio que useGeofenceCheck.ts. */
  function getCurrentPositionSafely(): Promise<GeolocationPosition | null> {
    return new Promise((resolve) => {
      if (!("geolocation" in navigator)) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve(position),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
      );
    });
  }

  function handleEntradaButtonClick() {
    entradaPhotoInputRef.current?.click();
  }

  async function handleEntradaPhotoSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Deja elegir la misma foto otra vez despues (ej. si el marcado fallo y
    // reintenta) -- sin esto, seleccionar el mismo archivo dos veces seguidas
    // no dispara el evento onChange la segunda vez.
    event.target.value = "";
    if (!file) {
      return;
    }
    await handlePunch("ENTRADA", file);
  }

  async function handlePunch(type: PunchType, photo?: File) {
    setPunchError(null);
    setIsPunching(type);
    try {
      if (photo) {
        const position = await getCurrentPositionSafely();
        const formData = new FormData();
        formData.append("type", type);
        formData.append("photo", photo);
        if (position) {
          formData.append("latitude", String(position.coords.latitude));
          formData.append("longitude", String(position.coords.longitude));
        }
        await apiClient.post("/time-entries", formData);
      } else {
        await apiClient.post("/time-entries", { type });
      }
      await loadAll();
    } catch (error) {
      setPunchError(translateApiError(t, error));
    } finally {
      setIsPunching(null);
    }
  }

  const shiftState = status ? getShiftState(status.validNextTypes) : "idle";
  const elapsedLabel =
    status?.openEntradaAt && shiftState === "working"
      ? formatElapsed(Date.now() - new Date(status.openEntradaAt).getTime())
      : null;
  const withinSchedule = status ? isWithinSchedule(status.scheduledStartTime, status.scheduledEndTime) : null;

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) {
      return t("greeting.morning", { ns: "hours" });
    }
    if (hour < 19) {
      return t("greeting.afternoon", { ns: "hours" });
    }
    return t("greeting.evening", { ns: "hours" });
  }, [t]);

  return (
    <div className="my-hours-page">
      <PageHeader title={t("title", { ns: "hours" })} />

      {status === undefined && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {status === null && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {status && (
        <>
          {user && (
            <p className="hours-greeting">
              {greeting}, {user.name.split(" ")[0]}
            </p>
          )}

          <div className="hours-action-card">
            {elapsedLabel && (
              <div className="hours-timer">
                <span className="hours-timer__value">{elapsedLabel}</span>
                <span className="hours-timer__label">{t("timer.workingSince", { ns: "hours" })}</span>
              </div>
            )}

            {withinSchedule !== null && (
              <span
                className={
                  withinSchedule ? "status-badge status-badge--success" : "status-badge status-badge--danger"
                }
              >
                {withinSchedule ? t("schedule.within", { ns: "hours" }) : t("schedule.outside", { ns: "hours" })}
              </span>
            )}

            <div className="hours-action-buttons">
              {shiftState === "idle" && (
                <>
                  {/* capture="environment" abre la camara trasera directo en
                      celulares (no la galeria) -- foto tomada en el momento,
                      no una vieja, para que sirva como control anti-fraude. */}
                  <input
                    ref={entradaPhotoInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    hidden
                    onChange={(event) => void handleEntradaPhotoSelected(event)}
                  />
                  <button
                    type="button"
                    className="punch-button punch-button--in"
                    onClick={handleEntradaButtonClick}
                    disabled={isPunching !== null}
                  >
                    <Camera size={18} aria-hidden="true" className="punch-button__icon" />
                    {isPunching === "ENTRADA"
                      ? t("punch.submitting", { ns: "hours" })
                      : t("actions.startShift", { ns: "hours" })}
                  </button>
                </>
              )}

              {shiftState === "working" && (
                <>
                  <button
                    type="button"
                    className="punch-button punch-button--lunch"
                    onClick={() => void handlePunch("ALMUERZO_INICIO")}
                    disabled={isPunching !== null}
                  >
                    {isPunching === "ALMUERZO_INICIO"
                      ? t("punch.submitting", { ns: "hours" })
                      : t("actions.startBreak", { ns: "hours" })}
                  </button>
                  <button
                    type="button"
                    className="punch-button punch-button--out"
                    onClick={() => void handlePunch("SALIDA")}
                    disabled={isPunching !== null}
                  >
                    {isPunching === "SALIDA"
                      ? t("punch.submitting", { ns: "hours" })
                      : t("actions.endShift", { ns: "hours" })}
                  </button>
                </>
              )}

              {shiftState === "onBreak" && (
                <button
                  type="button"
                  className="punch-button punch-button--in"
                  onClick={() => void handlePunch("ALMUERZO_FIN")}
                  disabled={isPunching !== null}
                >
                  {isPunching === "ALMUERZO_FIN"
                    ? t("punch.submitting", { ns: "hours" })
                    : t("actions.endBreak", { ns: "hours" })}
                </button>
              )}
            </div>

            {punchError && (
              <p className="form-error" role="alert">
                {punchError}
              </p>
            )}
          </div>

          <PeriodHoursCard
            title={t("period.today", { ns: "hours" })}
            normalLabel={t("stats.normal", { ns: "hours" })}
            overtimeLabel={t("stats.overtime", { ns: "hours" })}
            normalMinutes={status.normalMinutes}
            overtimeMinutes={status.overtimeMinutes}
          />
          {status.lunchMinutes > 0 && (
            <p className="hours-lunch-note">
              <Coffee size={16} aria-hidden="true" /> {t("stats.lunchToday", { ns: "hours" })}:{" "}
              {formatHoursFromMinutes(status.lunchMinutes)}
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
