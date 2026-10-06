import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { FileSpreadsheet } from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { isTopManagerRole } from "../types/auth";
import { downloadPayrollExport } from "../utils/reportExport";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function todayInputValue(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function firstOfMonthInputValue(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
}

/** Excel con las horas y el pago de todos los trabajadores en un periodo
 * (incluye Pension/AOV/AZV con las tasas de la pestaña Deducciones). */
export function HoursExportPage() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();

  const [from, setFrom] = useState(firstOfMonthInputValue);
  const [to, setTo] = useState(todayInputValue);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsDownloading(true);
    setError(await downloadPayrollExport(t, { from, to }));
    setIsDownloading(false);
  }

  if (!user) {
    return null;
  }

  if (!isTopManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="hours-export-page">
      <PageHeader title={t("export.title", { ns: "hours" })} />
      <p className="form-hint">{t("export.description", { ns: "hours" })}</p>

      <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
        <label>
          {t("export.from", { ns: "hours" })}
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} required />
        </label>
        <label>
          {t("export.to", { ns: "hours" })}
          <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} required />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" disabled={isDownloading}>
            <FileSpreadsheet size={18} aria-hidden="true" />{" "}
            {isDownloading ? t("export.downloading", { ns: "hours" }) : t("export.download", { ns: "hours" })}
          </button>
        </div>
      </form>
    </div>
  );
}
