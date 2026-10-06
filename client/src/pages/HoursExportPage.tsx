import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router-dom";
import { FileSpreadsheet } from "lucide-react";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { isTopManagerRole } from "../types/auth";
import type { User } from "../types/auth";
import { downloadHoursExport, downloadPayrollExport } from "../utils/reportExport";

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

type ExportKind = "hours" | "pay";

/** Excel de horas (por dia, con entrada/almuerzo/salida) o de horas y pago
 * (con Pension/AOV/AZV), de todos los trabajadores o de uno solo. Puede
 * llegar prellenado desde la hoja semanal (?from=&to=&userId=). */
export function HoursExportPage() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();
  const [searchParams] = useSearchParams();

  const [from, setFrom] = useState(searchParams.get("from") ?? firstOfMonthInputValue());
  const [to, setTo] = useState(searchParams.get("to") ?? todayInputValue());
  const [userId, setUserId] = useState(searchParams.get("userId") ?? "");
  const [workers, setWorkers] = useState<User[]>([]);
  const [downloading, setDownloading] = useState<ExportKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiClient
      .get<{ users: User[] }>("/auth/users")
      .then((response) => setWorkers(response.data.users.filter((u) => u.role !== "GERENTE" && u.isActive)))
      .catch(() => setWorkers([]));
  }, []);

  async function handleDownload(kind: ExportKind) {
    setError(null);
    setDownloading(kind);
    const params = { from, to, userId: userId || undefined };
    setError(kind === "hours" ? await downloadHoursExport(t, params) : await downloadPayrollExport(t, params));
    setDownloading(null);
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

      <form className="inline-form" onSubmit={(event) => event.preventDefault()}>
        <label>
          {t("export.workerLabel", { ns: "hours" })}
          <select value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="">{t("export.allWorkers", { ns: "hours" })}</option>
            {workers.map((worker) => (
              <option key={worker.id} value={worker.id}>
                {worker.name}
              </option>
            ))}
          </select>
        </label>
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
          <button type="button" disabled={downloading !== null} onClick={() => void handleDownload("hours")}>
            <FileSpreadsheet size={18} aria-hidden="true" />{" "}
            {downloading === "hours" ? t("export.downloading", { ns: "hours" }) : t("export.downloadHours", { ns: "hours" })}
          </button>
          <button type="button" disabled={downloading !== null} onClick={() => void handleDownload("pay")}>
            <FileSpreadsheet size={18} aria-hidden="true" />{" "}
            {downloading === "pay" ? t("export.downloading", { ns: "hours" }) : t("export.downloadPay", { ns: "hours" })}
          </button>
        </div>
      </form>
    </div>
  );
}
