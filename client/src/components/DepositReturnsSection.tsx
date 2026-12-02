import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { ToolTransferRequest } from "../types/inventory";
import type { UserMaterialTransfer } from "../types/stock";
import type { MaterialTransfer } from "../types/vehicleMaterial";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Cola de gestion de inventario: sobrante de materiales que un tecnico
 * devuelve al deposito de la empresa desde su Ban. Aceptar suma la cantidad
 * al stock central y la descuenta de la Ban. */
export function DepositReturnsSection() {
  const { t } = useTranslation(["materialRequests", "common"]);
  const [returns, setReturns] = useState<MaterialTransfer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [toolReturns, setToolReturns] = useState<ToolTransferRequest[]>([]);
  // Devoluciones desde "Mi vehículo" (inventario del tecnico: su nombre + Ban).
  const [technicianReturns, setTechnicianReturns] = useState<UserMaterialTransfer[]>([]);

  async function load() {
    apiClient
      .get<{ transfers: UserMaterialTransfer[] }>("/stock/transfers/deposit")
      .then((response) => setTechnicianReturns(response.data.transfers))
      .catch(() => undefined);
    // Herramientas devueltas desde la Ban o desde "Mis herramientas".
    apiClient
      .get<{ requests: ToolTransferRequest[] }>("/tool-assignments/transfer-requests/deposit")
      .then((response) => setToolReturns(response.data.requests))
      .catch(() => undefined);
    try {
      const response = await apiClient.get<{ transfers: MaterialTransfer[] }>("/vehicle-materials/transfers", {
        params: { status: "PENDIENTE" },
      });
      setReturns(response.data.transfers.filter((transfer) => transfer.toVehicleId === null));
    } catch (loadError) {
      setError(translateApiError(t, loadError));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function resolve(transferId: string, approved: boolean) {
    setError(null);
    setResolvingId(transferId);
    try {
      await apiClient.patch(`/vehicle-materials/transfers/${transferId}/resolve`, { approved });
      await load();
    } catch (resolveError) {
      setError(translateApiError(t, resolveError));
    } finally {
      setResolvingId(null);
    }
  }

  async function resolveTechnicianReturn(transferId: string, approved: boolean) {
    setError(null);
    setResolvingId(transferId);
    try {
      await apiClient.patch(`/stock/transfers/${transferId}/resolve`, { approved });
      await load();
    } catch (resolveError) {
      setError(translateApiError(t, resolveError));
    } finally {
      setResolvingId(null);
    }
  }

  async function resolveTool(requestId: string, approved: boolean) {
    setError(null);
    setResolvingId(requestId);
    try {
      await apiClient.patch(`/tool-assignments/transfer-requests/${requestId}/resolve`, { approved });
      await load();
    } catch (resolveError) {
      setError(translateApiError(t, resolveError));
    } finally {
      setResolvingId(null);
    }
  }

  return (
    <section className="deposit-returns">
      <h2 className="section-label">{t("depositReturns.title", { ns: "materialRequests" })}</h2>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {technicianReturns.length > 0 && (
        <ul className="card-list">
          {technicianReturns.map((transfer) => (
            <li key={transfer.id} className="card">
              <div className="card-header">
                <span className="card-title">
                  {transfer.quantity} {transfer.item.unit} — {transfer.item.name}
                </span>
              </div>
              <span className="card-meta">{t("depositReturns.toolFrom", { ns: "materialRequests", name: transfer.fromUser.name })}</span>
              <span className="card-meta">
                {t("depositReturns.sentAt", { ns: "materialRequests" })}: {formatDateTime(transfer.requestedAt)}
              </span>
              {transfer.note && <p className="card-description">{transfer.note}</p>}
              <div className="card-actions">
                <button
                  type="button"
                  onClick={() => void resolveTechnicianReturn(transfer.id, true)}
                  disabled={resolvingId === transfer.id}
                >
                  {t("depositReturns.accept", { ns: "materialRequests" })}
                </button>
                <button
                  type="button"
                  onClick={() => void resolveTechnicianReturn(transfer.id, false)}
                  disabled={resolvingId === transfer.id}
                >
                  {t("depositReturns.reject", { ns: "materialRequests" })}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {returns && returns.length === 0 && technicianReturns.length === 0 && (
        <p>{t("depositReturns.empty", { ns: "materialRequests" })}</p>
      )}

      {returns && returns.length > 0 && (
        <ul className="card-list">
          {returns.map((transfer) => (
            <li key={transfer.id} className="card">
              <div className="card-header">
                <span className="card-title">
                  {transfer.quantity} {transfer.item.unit} — {transfer.item.name}
                </span>
              </div>
              <span className="card-meta">
                {t("depositReturns.from", {
                  ns: "materialRequests",
                  name: transfer.requestedBy.name,
                  plate: transfer.fromVehicle.plate,
                })}
              </span>
              <span className="card-meta">
                {t("depositReturns.sentAt", { ns: "materialRequests" })}: {formatDateTime(transfer.requestedAt)}
              </span>
              {transfer.note && <p className="card-description">{transfer.note}</p>}
              <div className="card-actions">
                <button type="button" onClick={() => void resolve(transfer.id, true)} disabled={resolvingId === transfer.id}>
                  {t("depositReturns.accept", { ns: "materialRequests" })}
                </button>
                <button type="button" onClick={() => void resolve(transfer.id, false)} disabled={resolvingId === transfer.id}>
                  {t("depositReturns.reject", { ns: "materialRequests" })}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {toolReturns.length > 0 && (
        <>
          <h3>{t("depositReturns.toolsTitle", { ns: "materialRequests" })}</h3>
          <ul className="card-list">
            {toolReturns.map((request) => (
              <li key={request.id} className="card">
                <div className="card-header">
                  <span className="card-title">{request.toolAssignment.item.name}</span>
                </div>
                <span className="card-meta">
                  {t("depositReturns.toolFrom", {
                    ns: "materialRequests",
                    name: request.fromUser?.name ?? request.fromVehicle?.plate ?? "—",
                  })}
                </span>
                <span className="card-meta">
                  {t("depositReturns.sentAt", { ns: "materialRequests" })}: {formatDateTime(request.requestedAt)}
                </span>
                <div className="card-actions">
                  <button type="button" onClick={() => void resolveTool(request.id, true)} disabled={resolvingId === request.id}>
                    {t("depositReturns.accept", { ns: "materialRequests" })}
                  </button>
                  <button type="button" onClick={() => void resolveTool(request.id, false)} disabled={resolvingId === request.id}>
                    {t("depositReturns.reject", { ns: "materialRequests" })}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
