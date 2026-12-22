import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { AdvanceRequest } from "../types/advance";
import { formatCurrency } from "../utils/formatCurrency";
import { requestAlertsRefresh } from "../types/alerts";

/** Cola de solicitudes de adelanto pendientes (Administrador/Gerente), arriba
 * de la liquidacion: aprobar crea el adelanto de sueldo que la liquidacion y
 * el Excel de fin de mes restan solos. */
export function AdvanceRequestsQueue() {
  const { t } = useTranslation(["payroll", "common"]);
  const [requests, setRequests] = useState<AdvanceRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  async function load() {
    try {
      const response = await apiClient.get<{ requests: AdvanceRequest[] }>("/advances", {
        params: { status: "PENDIENTE" },
      });
      setRequests(response.data.requests);
    } catch (loadError) {
      setError(translateApiError(t, loadError));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function resolve(requestId: string, approved: boolean) {
    setError(null);
    setResolvingId(requestId);
    try {
      await apiClient.patch(`/advances/${requestId}/resolve`, { approved });
      requestAlertsRefresh();
      await load();
    } catch (resolveError) {
      setError(translateApiError(t, resolveError));
    } finally {
      setResolvingId(null);
    }
  }

  return (
    <section className="advance-queue">
      <h2 className="section-label">{t("advanceQueue.title", { ns: "payroll" })}</h2>
      <p className="form-hint">{t("advanceQueue.approveHint", { ns: "payroll" })}</p>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {requests && requests.length === 0 && <p>{t("advanceQueue.empty", { ns: "payroll" })}</p>}

      {requests && requests.length > 0 && (
        <ul className="card-list">
          {requests.map((request) => (
            <li key={request.id} className="card">
              <div className="card-header">
                <span className="card-title">{request.user.name}</span>
                <span className="status-badge">{formatCurrency(request.amount)}</span>
              </div>
              <span className="card-meta">
                {t("advanceQueue.requestedAt", {
                  ns: "payroll",
                  date: new Date(request.requestedAt).toLocaleDateString(),
                })}
              </span>
              {request.note && <p className="card-description">{request.note}</p>}
              <div className="card-actions">
                <button type="button" onClick={() => void resolve(request.id, true)} disabled={resolvingId === request.id}>
                  {t("advanceQueue.approve", { ns: "payroll" })}
                </button>
                <button type="button" onClick={() => void resolve(request.id, false)} disabled={resolvingId === request.id}>
                  {t("advanceQueue.reject", { ns: "payroll" })}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
