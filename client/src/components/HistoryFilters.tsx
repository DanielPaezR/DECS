import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";
import { EMPTY_HISTORY_FILTER } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";

interface HistoryFiltersProps {
  value: HistoryFilterValue;
  onChange: (value: HistoryFilterValue) => void;
  placeholder: string;
}

/** Buscador + filtro por mes y por dia para los historiales (tanqueadas,
 * solicitudes de materiales, reportes...). */
export function HistoryFilters({ value, onChange, placeholder }: HistoryFiltersProps) {
  const { t } = useTranslation("common");
  const hasAny = Boolean(value.search || value.month || value.day);
  return (
    <div className="history-filters">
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
      <label className="history-filters__field">
        {t("history.month")}
        <input type="month" value={value.month} onChange={(event) => onChange({ ...value, month: event.target.value, day: "" })} />
      </label>
      <label className="history-filters__field">
        {t("history.day")}
        <input
          type="date"
          value={value.day}
          onChange={(event) => onChange({ ...value, day: event.target.value, month: event.target.value ? event.target.value.slice(0, 7) : value.month })}
        />
      </label>
      {hasAny && (
        <button type="button" className="history-filters__clear" onClick={() => onChange(EMPTY_HISTORY_FILTER)}>
          <X size={14} aria-hidden="true" /> {t("history.clear")}
        </button>
      )}
    </div>
  );
}
