import axios from "axios";
import type { TFunction } from "i18next";
import { apiClient } from "../api/client";
import { translateErrorCode, type ApiErrorBody } from "../api/apiError";

export type ReportExportType = "project" | "worker" | "client";
export type ReportExportFormat = "pdf" | "xlsx";

function extractFilename(contentDisposition: unknown, fallback: string): string {
  if (typeof contentDisposition !== "string") {
    return fallback;
  }
  const match = /filename="?([^"]+)"?/.exec(contentDisposition);
  return match?.[1] ?? fallback;
}

/**
 * axios con responseType "blob" deja el cuerpo del error tambien como Blob
 * (no lo parsea como JSON aunque el servidor haya mandado un errorCode) —
 * hay que leerlo aparte para poder traducirlo, translateApiError no sirve
 * directo aca.
 */
async function blobErrorToMessage(t: TFunction, error: unknown): Promise<string> {
  if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
    try {
      const text = await error.response.data.text();
      const body = JSON.parse(text) as ApiErrorBody;
      return translateErrorCode(t, body.errorCode);
    } catch {
      // el cuerpo no era JSON (ej. error de red antes de llegar al servidor)
    }
  }
  return translateErrorCode(t, undefined);
}

/** Crea un <a download> efimero apuntando a un blob: URL, sin pasar por el
 * filesystem del servidor en ningun momento. */
function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Descarga directa del archivo (Content-Disposition: attachment). Devuelve
 * null si la descarga arrancó bien, o un mensaje de error ya traducido si falló.
 */
export async function downloadReportExport(
  t: TFunction,
  type: ReportExportType,
  id: string,
  format: ReportExportFormat,
): Promise<string | null> {
  try {
    const response = await apiClient.get<Blob>("/reports/export", {
      params: { type, id, format },
      responseType: "blob",
    });
    triggerBlobDownload(response.data, extractFilename(response.headers["content-disposition"], `reporte.${format}`));
    return null;
  } catch (error) {
    return blobErrorToMessage(t, error);
  }
}

export interface ActivitiesReportExportFilters {
  from?: string;
  to?: string;
  projectId?: string;
  workerId?: string;
  status?: string;
}

/**
 * Excel del reporte de actividades con los mismos filtros aplicados en
 * pantalla (ver GET /reports/activities/export) — no es id-based como
 * downloadReportExport de arriba, es el mismo conjunto de query params que
 * ActivitiesReportPage ya usa para cargar la lista.
 */
export async function downloadActivitiesReportExport(
  t: TFunction,
  filters: ActivitiesReportExportFilters,
): Promise<string | null> {
  try {
    const response = await apiClient.get<Blob>("/reports/activities/export", {
      params: filters,
      responseType: "blob",
    });
    triggerBlobDownload(response.data, extractFilename(response.headers["content-disposition"], "reporte-de-actividades.xlsx"));
    return null;
  } catch (error) {
    return blobErrorToMessage(t, error);
  }
}

/** Excel de horas y pago de todos los trabajadores en [from, to] (YYYY-MM-DD) -- GET /payroll/export. */
export async function downloadPayrollExport(
  t: TFunction,
  range: { from: string; to: string; userId?: string },
): Promise<string | null> {
  try {
    const response = await apiClient.get<Blob>("/payroll/export", { params: range, responseType: "blob" });
    triggerBlobDownload(
      response.data,
      extractFilename(response.headers["content-disposition"], `horas-y-pago-${range.from}-al-${range.to}.xlsx`),
    );
    return null;
  } catch (error) {
    return blobErrorToMessage(t, error);
  }
}

export interface StockExportParams {
  scope: "general" | "folder" | "project" | "technician" | "deliveries" | "movements";
  id?: string;
  from?: string;
  to?: string;
  /** Filtros del historial de movimientos (scope "movements"). */
  type?: string;
  status?: string;
  userId?: string;
  q?: string;
  format: ReportExportFormat;
}

/** Informe de inventario (carpeta, proyecto, tecnico, entregas o general) en Excel o PDF -- GET /stock/export. */
export async function downloadStockExport(t: TFunction, params: StockExportParams): Promise<string | null> {
  try {
    const response = await apiClient.get<Blob>("/stock/export", { params, responseType: "blob" });
    triggerBlobDownload(
      response.data,
      extractFilename(response.headers["content-disposition"], `inventario-${params.scope}.${params.format}`),
    );
    return null;
  } catch (error) {
    return blobErrorToMessage(t, error);
  }
}

/** Excel del informe de horas en [from, to] (YYYY-MM-DD), de todos o de un trabajador -- GET /time-entries/export. */
export async function downloadHoursExport(
  t: TFunction,
  params: { from: string; to: string; userId?: string },
): Promise<string | null> {
  try {
    const response = await apiClient.get<Blob>("/time-entries/export", { params, responseType: "blob" });
    triggerBlobDownload(
      response.data,
      extractFilename(response.headers["content-disposition"], `horas-${params.from}-al-${params.to}.xlsx`),
    );
    return null;
  } catch (error) {
    return blobErrorToMessage(t, error);
  }
}

export interface WorkLogExportParams {
  from?: string;
  to?: string;
  projectId?: string;
  workerId?: string;
  clientId?: string;
  q?: string;
  format: ReportExportFormat;
}

/** Registro de trabajos (horas por actividad) con los filtros de la pantalla -- GET /work-log/export. */
export async function downloadWorkLogExport(t: TFunction, params: WorkLogExportParams): Promise<string | null> {
  try {
    const response = await apiClient.get<Blob>("/work-log/export", { params, responseType: "blob" });
    triggerBlobDownload(
      response.data,
      extractFilename(response.headers["content-disposition"], `registro-de-trabajos.${params.format}`),
    );
    return null;
  } catch (error) {
    return blobErrorToMessage(t, error);
  }
}
