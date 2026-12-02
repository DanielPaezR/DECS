import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isInventoryRole } from "../types/auth";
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
  const { user } = useAuth();

  const [requests, setRequests] = useState<FuelRequest[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<FuelRequestStatus | "">("PENDIENTE");
  const [dateFilter, setDateFilter] = useState("");

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolvingAction, setResolvingAction] = useState<ResolveAction | null>(null);
  const [completeDate, setCompleteDate] = useState(todayDateInputValue);
  const [completeCost, setCompleteCost] = useState("");
  const [completeLiters, setCompleteLiters] = useState("");
  const [completeOdometer, setCompleteOdometer] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  async function loadRequests() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ requests: FuelRequest[] }>("/fuel-requests", {
        params: { ...(statusFilter ? { status: statusFilter } : {}), ...(dateFilter ? { date: dateFilter } : {}) },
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
  }, [statusFilter, dateFilter]);

  function openResolve(requestId: string, action: ResolveAction) {
    setResolvingId(requestId);
    setResolvingAction(action);
    setCompleteDate(todayDateInputValue());
    setCompleteCost("");
    setCompleteLiters("");
    setCompleteOdometer("");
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
      const payload =
        resolvingAction === "COMPLETADA"
          ? {
              status: "COMPLETADA",
              date: new Date(completeDate).toISOString(),
              cost: Number(completeCost),
              liters: completeLiters ? Number(completeLiters) : undefined,
              odometerReading: completeOdometer ? Number(completeOdometer) : undefined,
              resolutionNote: resolutionNote || undefined,
            }
          : { status: "RECHAZADA", resolutionNote: resolutionNote || undefined };
      await apiClient.patch(`/fuel-requests/${resolvingId}/resolve`, payload);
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
  if (!isInventoryRole(user.role)) {
    return <Navigate to="/" replace />;
  }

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
      <div className="fuel-date-filter">
        <label className="status-filter">
          {t("dateFilterLabel", { ns: "fuelRequests" })}
          <input
            type="date"
            value={dateFilter}
            onChange={(event) => {
              setDateFilter(event.target.value);
              // Buscando por dia, lo normal es querer verlas todas (ya tanqueadas incluidas).
              if (event.target.value && statusFilter === "PENDIENTE") {
                setStatusFilter("");
              }
            }}
          />
        </label>
        {dateFilter && (
          <button type="button" onClick={() => setDateFilter("")}>
            {t("dateFilterClear", { ns: "fuelRequests" })}
          </button>
        )}
      </div>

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
          <ul className="card-list">
            {requests.map((request) => (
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
                        <label>
                          {t("litersLabel", { ns: "fuelRequests" })}
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={completeLiters}
                            onChange={(event) => setCompleteLiters(event.target.value)}
                          />
                        </label>
                        <label>
                          {t("odometerLabel", { ns: "fuelRequests" })}
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={completeOdometer}
                            onChange={(event) => setCompleteOdometer(event.target.value)}
                          />
                        </label>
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
        ))}
    </div>
  );
}
