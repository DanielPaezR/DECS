import { useState } from "react";
import { useTranslation } from "react-i18next";
import { downloadStockExport } from "../utils/reportExport";
import type { StockExportParams } from "../utils/reportExport";

interface StockReportButtonsProps {
  scope: StockExportParams["scope"];
  id?: string;
  from?: string;
  to?: string;
  /** Texto antes de los botones (por defecto "Informe:"). */
  label?: string;
  /** Sin texto delante (botones en la cabecera de la pagina). */
  compact?: boolean;
}

/** Descarga el informe de esa parte del inventario en Excel o en PDF. */
export function StockReportButtons({ scope, id, from, to, label, compact }: StockReportButtonsProps) {
  const { t } = useTranslation(["stock", "common"]);
  const [busyFormat, setBusyFormat] = useState<StockExportParams["format"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleDownload(format: StockExportParams["format"]) {
    setError(null);
    setBusyFormat(format);
    const message = await downloadStockExport(t, { scope, id, from, to, format });
    setError(message);
    setBusyFormat(null);
  }

  return (
    <div className={compact ? "stock-report-buttons stock-report-buttons--compact" : "stock-report-buttons"}>
      {!compact && <span className="stock-report-buttons__label">{label ?? t("reportLabel", { ns: "stock" })}</span>}
      <button type="button" disabled={busyFormat !== null} onClick={() => void handleDownload("xlsx")}>
        {busyFormat === "xlsx" ? t("downloading", { ns: "stock" }) : t("reportExcel", { ns: "stock" })}
      </button>
      <button type="button" disabled={busyFormat !== null} onClick={() => void handleDownload("pdf")}>
        {busyFormat === "pdf" ? t("downloading", { ns: "stock" }) : t("reportPdf", { ns: "stock" })}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
