import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MediaFilePreview } from "../components/MediaFilePreview";
import { PageHeader } from "../components/PageHeader";
import { PhotoInput } from "../components/PhotoInput";
import { HistoryFilters } from "../components/HistoryFilters";
import { EMPTY_HISTORY_FILTER, arubaDayKey, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { canManageInventory } from "../types/auth";
import { FUEL_REQUEST_STATUSES } from "../types/vehicle";
import type { FuelRequest, FuelRequestStatus } from "../types/vehicle";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function todayDateInputValue(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

type ResolveAction = "COMPLETADA" | "RECHAZADA";

export function FuelRequestsPage() {
  const { t } = useTranslation(["fuelRequests", "common"]);
  const { user, permissions } = useAuth();

  const [requests, setRequests] = useState<FuelRequest[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Por defecto todo: arriba lo pendiente y abajo el historial.
  const [statusFilter, setStatusFilter] = useState<FuelRequestStatus | "">("");
  const [history, setHistory] = useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolvingAction, setResolvingAction] = useState<ResolveAction | null>(null);
  const [completeDate, setCompleteDate] = useState(todayDateInputValue);
  const [completeCost, setCompleteCost] = useState("");
  const [completeInvoice, setCompleteInvoice] = useState<File | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  async function loadRequests() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ requests: FuelRequest[] }>("/fuel-requests", {
        params: statusFilter ? { status: statusFilter } : undefined,
      });
      setRequests(response.data.requests);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  function openResolve(requestId: string, action: ResolveAction) {
    setResolvingId(requestId);
    setResolvingAction(action);
    setCompleteDate(todayDateInputValue());
    setCompleteCost("");
    setCompleteInvoice(null);
    setResolutionNote("");
    setResolveError(null);
  }

  async function handleResolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resolvingId || !resolvingAction) {
      return;
    }
    setResolveError(null);
    setIsResolving(true);
    try {
      if (resolvingAction === "COMPLETADA") {
        // Multipart: va con la foto de la factura.
        const formData = new FormData();
        formData.append("status", "COMPLETADA");
        formData.append("date", new Date(completeDate).toISOString());
        formData.append("cost", String(Number(completeCost)));
        if (resolutionNote) {
          formData.append("resolutionNote", resolutionNote);
        }
        if (completeInvoice) {
          formData.append("invoice", completeInvoice);
        }
        await apiClient.patch(`/fuel-requests/${resolvingId}/resolve`, formData);
      } else {
        await apiClient.patch(`/fuel-requests/${resolvingId}/resolve`, {
          status: "RECHAZADA",
          resolutionNote: resolutionNote || undefined,
        });
      }
      setResolvingId(null);
      setResolvingAction(null);
      await loadRequests();
    } catch (error) {
      setResolveError(translateApiError(t, error));
    } finally {
      setIsResolving(false);
    }
  }

  if (!user) {
    return null;
  }

  // Cola de gestion: solo Mercaderista/Administrador/Gerente (ver
  // fuel-requests.routes.ts, mismo INVENTORY_ROLES que material-requests).
  if (!canManageInventory(user.role, permissions)) {
    return <Navigate to="/" replace />;
  }

  // Dia de la tanqueada (fecha cargada al completarla) o, si no se tanqueo, el dia en que se pidio.
  const dayOf = (request: FuelRequest) =>
    request.fuelLog ? arubaDayKey(request.fuelLog.date, true) : arubaDayKey(request.requestedAt);
  const shown = (requests ?? []).filter((request) =>
    matchesHistory(history, dayOf(request), [
      request.vehicle.plate,
      request.vehicle.brand,
      request.vehicle.model,
      request.requestedBy.name,
      request.note,
      request.resolvedBy?.name,
      request.resolutionNote,
    ]),
  );
  const pendingRequests = shown.filter((request) => request.status === "PENDIENTE");
  const pastRequests = shown
    .filter((request) => request.status !== "PENDIENTE")
    .sort((x, y) => (y.resolvedAt ?? y.requestedAt).localeCompare(x.resolvedAt ?? x.requestedAt));

  const renderList = (list: FuelRequest[]) => (
        <ul className="card-list">
          {list.map((request) => (
            <li key={request.id} className="card">
              <div className="card-header">
                <span className="card-title">
                  {request.vehicle.plate} — {request.vehicle.brand} {request.vehicle.model}
                </span>
                <span className="status-badge">
                  {translateStatus(t, "common", "fuelRequestStatus", request.status)}
                </span>
              </div>
              <span className="card-meta">
                {t("requestedByLabel", { ns: "fuelRequests" })}: {request.requestedBy.name}
              </span>
              <span className="card-meta">
                {t("requestedAtLabel", { ns: "fuelRequests" })}: {formatDateTime(request.requestedAt)}
              </span>
              {request.note && (
                <p className="card-description">
                  {t("noteLabel", { ns: "fuelRequests" })}: {request.note}
                </p>
              )}
  
              {request.resolvedBy && (
                <p className="card-description">
                  {t("resolvedByLabel", { ns: "fuelRequests" })}: {request.resolvedBy.name}
                  {request.resolutionNote ? ` — ${request.resolutionNote}` : ""}
                </p>
              )}
                {request.resolvedAt && (
                  <span className="card-meta">
                    {t(request.status === "RECHAZADA" ? "rejectedAtLabel" : "approvedAtLabel", { ns: "fuelRequests" })}:{" "}
                    {formatDateTime(request.resolvedAt)}
                  </span>
                )}
                {request.fuelLog && (
                  <p className="card-description fuel-log-summary">
                    ⛽ {t("filledOnLabel", { ns: "fuelRequests" })}{" "}
                    {new Date(`${request.fuelLog.date.slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC" })} ·{" "}
                    Afl. {Number(request.fuelLog.cost).toFixed(2)}
                    {request.fuelLog.liters ? ` · ${Number(request.fuelLog.liters)} L` : ""}
                    {request.fuelLog.odometerReading !== null ? ` · ${request.fuelLog.odometerReading} km` : ""}
                    {request.fuelLog.invoicePhotoUrl && (
                      <>
                        {" · "}
                        <a href={request.fuelLog.invoicePhotoUrl} target="_blank" rel="noreferrer">
                          {t("viewInvoice", { ns: "fuelRequests" })}
                        </a>
                      </>
                    )}
                  </p>
                )}
  
              {request.status === "PENDIENTE" && (
                <div className="card-actions">
                  <button type="button" onClick={() => openResolve(request.id, "COMPLETADA")}>
                    {t("completeButton", { ns: "fuelRequests" })}
                  </button>
                  <button type="button" onClick={() => openResolve(request.id, "RECHAZADA")}>
                    {t("rejectButton", { ns: "fuelRequests" })}
                  </button>
                </div>
              )}
  
              {resolvingId === request.id && resolvingAction && (
                <form className="inline-form" onSubmit={(event) => void handleResolve(event)}>
                  <h2>
                    {resolvingAction === "COMPLETADA"
                      ? t("completeFormTitle", { ns: "fuelRequests" })
                      : t("rejectFormTitle", { ns: "fuelRequests" })}
                  </h2>
  
                  {resolvingAction === "COMPLETADA" && (
                    <>
                      <label>
                        {t("dateLabel", { ns: "fuelRequests" })}
                        <input
                          type="date"
                          value={completeDate}
                          onChange={(event) => setCompleteDate(event.target.value)}
                          required
                        />
                      </label>
                      <label>
                        {t("costLabel", { ns: "fuelRequests" })}
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={completeCost}
                          onChange={(event) => setCompleteCost(event.target.value)}
                          required
                        />
                      </label>
                      <div className="photo-field">
                        <span>{t("invoicePhotoLabel", { ns: "fuelRequests" })}</span>
                        <PhotoInput onChange={setCompleteInvoice} />
                      </div>
                      {completeInvoice && <MediaFilePreview file={completeInvoice} />}
                    </>
                  )}
  
                  <label>
                    {t("resolutionNoteLabel", { ns: "fuelRequests" })}
                    <textarea value={resolutionNote} onChange={(event) => setResolutionNote(event.target.value)} />
                  </label>
  
                  {resolveError && (
                    <p className="form-error" role="alert">
                      {resolveError}
                    </p>
                  )}
                  <div className="form-actions">
                    <button type="submit" disabled={isResolving}>
                      {isResolving
                        ? t("resolveSubmitting", { ns: "fuelRequests" })
                        : t("resolveSubmit", { ns: "fuelRequests" })}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResolvingId(null);
                        setResolvingAction(null);
                      }}
                    >
                      {t("actions.cancel", { ns: "common" })}
                    </button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
  );

  return (
    <div className="fuel-requests-page">
      <PageHeader title={t("title", { ns: "fuelRequests" })} />

      <label className="status-filter">
        {t("statusFilterLabel", { ns: "fuelRequests" })}
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as FuelRequestStatus | "")}>
          <option value="">{t("statusFilterAll", { ns: "fuelRequests" })}</option>
          {FUEL_REQUEST_STATUSES.map((value) => (
            <option key={value} value={value}>
              {translateStatus(t, "common", "fuelRequestStatus", value)}
            </option>
          ))}
        </select>
      </label>
      <HistoryFilters
        value={history}
        onChange={setHistory}
        placeholder={t("searchPlaceholder", { ns: "fuelRequests" })}
        dates={(requests ?? []).map(dayOf)}
      />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading &&
        !loadError &&
        requests &&
        (requests.length === 0 ? (
          <p>{t("empty", { ns: "fuelRequests" })}</p>
        ) : (
          <>
            {pendingRequests.length > 0 && (
              <section>
                <h2 className="section-label history-section-title">
                  {t("history.pending", { ns: "common", count: pendingRequests.length })}
                </h2>
                {renderList(pendingRequests)}
              </section>
            )}
            {pastRequests.length > 0 && (
              <section>
                <h2 className="section-label history-section-title">
                  {t("history.past", { ns: "common", count: pastRequests.length })}
                </h2>
                {renderList(pastRequests)}
              </section>
            )}
            {pendingRequests.length === 0 && pastRequests.length === 0 && <p>{t("history.noMatches", { ns: "common" })}</p>}
          </>
        ))}
    </div>
  );
}
