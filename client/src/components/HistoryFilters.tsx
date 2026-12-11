import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { monthLong, weekdayShort } from "../i18n/calendarLabels";
import { addDays, dayKey, getWeekDays, startOfWeek } from "../utils/calendarDays";
import { EMPTY_HISTORY_FILTER } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";

interface HistoryFiltersProps {
  value: HistoryFilterValue;
  onChange: (value: HistoryFilterValue) => void;
  placeholder: string;
  /** Solo el buscador, sin calendario. */
  searchOnly?: boolean;
  /** Dia (YYYY-MM-DD) de cada registro: el calendario muestra cuantos hay por dia. */
  dates?: string[];
}

function monthKeyOf(date: Date): string {
  return dayKey(date).slice(0, 7);
}

function monthStart(monthKey: string): Date {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(year, month - 1, 1);
}

/** Dias que se dibujan para el mes (semanas completas, de lunes a domingo). */
function monthGrid(monthKey: string): Date[] {
  const first = monthStart(monthKey);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const start = startOfWeek(first);
  const end = addDays(startOfWeek(last), 6);
  const total = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  return Array.from({ length: total }, (_, index) => addDays(start, index));
}

/** Buscador + calendario del mes (la misma idea que Actividades): se ve el mes
 * completo y al tocar un dia quedan solo los registros de ese dia. Se usa en
 * todos los historiales (gasolina, solicitudes, evidencias, reportes...). */
export function HistoryFilters({ value, onChange, placeholder, searchOnly, dates }: HistoryFiltersProps) {
  const { t } = useTranslation("common");
  const todayKey = dayKey(new Date());
  // Mes que se esta viendo en el calendario (aunque el filtro sea "todo").
  const [viewMonth, setViewMonth] = useState(() => value.month || value.day.slice(0, 7) || todayKey.slice(0, 7));
  const hasAny = Boolean(value.search || value.month || value.day);

  const counts = new Map<string, number>();
  for (const key of dates ?? []) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  function moveMonth(delta: number) {
    const start = monthStart(viewMonth);
    const next = monthKeyOf(new Date(start.getFullYear(), start.getMonth() + delta, 1));
    setViewMonth(next);
    // Al pasar de mes se muestra ese mes completo.
    onChange({ ...value, month: next, day: "" });
  }

  function pickDay(key: string) {
    if (value.day === key) {
      // Tocar el mismo dia otra vez vuelve al mes completo.
      onChange({ ...value, month: key.slice(0, 7), day: "" });
      return;
    }
    setViewMonth(key.slice(0, 7));
    onChange({ ...value, month: key.slice(0, 7), day: key });
  }

  const monthDate = monthStart(viewMonth);
  const days = monthGrid(viewMonth);
  const weekdays = getWeekDays(monthDate).map((day) => weekdayShort(t, day));
  const showing = value.day
    ? t("history.showingDay", {
        day: Number(value.day.slice(8, 10)),
        month: monthLong(t, monthStart(value.day.slice(0, 7))),
      })
    : value.month
      ? t("history.showingMonth", {
          month: monthLong(t, monthStart(value.month)),
          year: value.month.slice(0, 4),
        })
      : t("history.showingAll");

  return (
    <div className="history-filters">
      <div className="history-filters__top">
        <label className="history-filters__search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={value.search}
            onChange={(event) => onChange({ ...value, search: event.target.value })}
            placeholder={placeholder}
            aria-label={placeholder}
          />
        </label>
        {hasAny && (
          <button type="button" className="history-filters__clear" onClick={() => onChange(EMPTY_HISTORY_FILTER)}>
            <X size={14} aria-hidden="true" /> {t("history.clear")}
          </button>
        )}
      </div>

      {!searchOnly && (
        <div className="filter-calendar notranslate" translate="no">
          <div className="filter-calendar__header">
            <button type="button" onClick={() => moveMonth(-1)} aria-label={t("history.prevMonth")}>
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <strong className="filter-calendar__month">
              {monthLong(t, monthDate)} {monthDate.getFullYear()}
            </strong>
            <button type="button" onClick={() => moveMonth(1)} aria-label={t("history.nextMonth")}>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="filter-calendar__status">
            <span>{showing}</span>
            {value.month ? (
              <button type="button" onClick={() => onChange({ ...value, month: "", day: "" })}>
                {t("history.seeAll")}
              </button>
            ) : (
              <button type="button" onClick={() => onChange({ ...value, month: viewMonth, day: "" })}>
                {t("history.onlyThisMonth")}
              </button>
            )}
          </div>
          <div className="filter-calendar__weekdays">
            {weekdays.map((label, index) => (
              <span key={`${label}-${index}`}>{label}</span>
            ))}
          </div>
          <div className="filter-calendar__grid">
            {days.map((day) => {
              const key = dayKey(day);
              const count = counts.get(key) ?? 0;
              const className = [
                "filter-calendar__day",
                key.slice(0, 7) !== viewMonth && "filter-calendar__day--outside",
                key === todayKey && "filter-calendar__day--today",
                key === value.day && "filter-calendar__day--selected",
                count > 0 && "filter-calendar__day--has",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <button type="button" key={key} className={className} onClick={() => pickDay(key)} aria-pressed={key === value.day}>
                  <span>{day.getDate()}</span>
                  {count > 0 && <span className="filter-calendar__count">{count}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
