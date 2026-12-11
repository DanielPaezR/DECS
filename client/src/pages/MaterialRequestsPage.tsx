import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { DepositReturnsSection } from "../components/DepositReturnsSection";
import { PageHeader } from "../components/PageHeader";
import { HistoryFilters } from "../components/HistoryFilters";
import { EMPTY_HISTORY_FILTER, arubaDayKey, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isInventoryRole } from "../types/auth";
import { MATERIAL_REQUEST_STATUSES } from "../types/inventory";
import type { MaterialRequest, MaterialRequestStatus } from "../types/inventory";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

// Mismas transiciones permitidas que el backend (ver material-requests.service.ts).
const NEXT_ACTIONS: Record<MaterialRequestStatus, MaterialRequestStatus[]> = {
  PENDIENTE: ["APROBADA", "RECHAZADA", "ENTREGADA"],
  APROBADA: ["ENTREGADA"],
  RECHAZADA: [],
  ENTREGADA: [],
};

export function MaterialRequestsPage() {
  const { t } = useTranslation(["materialRequests", "common"]);
  const { user } = useAuth();

  const [requests, setRequests] = useState<MaterialRequest[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Por defecto todo: arriba lo que falta atender y abajo el historial.
  const [statusFilter, setStatusFilter] = useState<MaterialRequestStatus | "">("");
  const [history, setHistory] = useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolvingTarget, setResolvingTarget] = useState<MaterialRequestStatus | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  async function loadRequests() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ requests: MaterialRequest[] }>("/material-requests", {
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

  function openResolve(requestId: string, target: MaterialRequestStatus) {
    setResolvingId(requestId);
    setResolvingTarget(target);
    setResolutionNote("");
    setResolveError(null);
  }

  async function handleResolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resolvingId || !resolvingTarget) {
      return;
    }
    setResolveError(null);
    setIsResolving(true);
    try {
      await apiClient.patch(`/material-requests/${resolvingId}/resolve`, {
        status: resolvingTarget,
        resolutionNote: resolutionNote || undefined,
      });
      setResolvingId(null);
      setResolvingTarget(null);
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

  // Cola de gestion: solo Mercaderista/Jefe (ver material-requests.routes.ts).
  if (!isInventoryRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  const shown = (requests ?? []).filter((request) =>
    matchesHistory(history, arubaDayKey(request.createdAt), [
      request.item?.name,
      request.itemNameFreeText,
      request.requestedBy.name,
      request.project?.name,
      request.reason,
      request.resolvedBy?.name,
      request.resolutionNote,
    ]),
  );
  // Falta atender: pendientes y aprobadas sin entregar (las mas viejas primero).
  const openRequests = shown.filter((request) => request.status === "PENDIENTE" || request.status === "APROBADA");
  const pastRequests = shown
    .filter((request) => request.status === "ENTREGADA" || request.status === "RECHAZADA")
    .sort((x, y) => (y.resolvedAt ?? y.createdAt).localeCompare(x.resolvedAt ?? x.createdAt));

  const renderList = (list: MaterialRequest[]) => (
        <ul className="card-list">
          {list.map((request) => (
            <li key={request.id} className="card">
              <div className="card-header">
                <span className="card-title">{request.item?.name ?? request.itemNameFreeText}</span>
                <span className="status-badge">
                  {translateStatus(t, "common", "materialRequestStatus", request.status)}
                </span>
              </div>
              <span className="card-meta">
                {t("quantityLabel", { ns: "materialRequests" })}: {request.quantity}
                {request.item ? ` ${request.item.unit}` : ""}
              </span>
              <span className="card-meta">
                {t("projectLabel", { ns: "materialRequests" })}:{" "}
                {request.project?.name ?? t("projectGeneralOption", { ns: "materialRequests" })}
              </span>
              <span className="card-meta">
                {t("requestedByLabel", { ns: "materialRequests" })}: {request.requestedBy.name}
              </span>
              <span className="card-meta">
                {t("requestedAtLabel", { ns: "materialRequests" })}: {formatDate(request.createdAt)}
              </span>
              {request.resolvedAt && (
                <span className="card-meta">
                  {t(`resolvedAtLabel.${request.status}`, { ns: "materialRequests", defaultValue: "" })}: {formatDate(request.resolvedAt)}
                </span>
              )}
              <p className="card-description">{request.reason}</p>
  
              {request.resolvedBy && (
                <p className="card-description">
                  {t("resolvedByLabel", { ns: "materialRequests" })}: {request.resolvedBy.name}
                  {request.resolutionNote ? ` — ${request.resolutionNote}` : ""}
                </p>
              )}
  
              {NEXT_ACTIONS[request.status].length > 0 && (
                <div className="card-actions">
                  {NEXT_ACTIONS[request.status].map((target) => (
                    <button key={target} type="button" onClick={() => openResolve(request.id, target)}>
                      {t(`resolveAction.${target}`, { ns: "materialRequests" })}
                    </button>
                  ))}
                </div>
              )}
  
              {resolvingId === request.id && resolvingTarget && (
                <form className="inline-form" onSubmit={(event) => void handleResolve(event)}>
                  <h2>{t(`resolveAction.${resolvingTarget}`, { ns: "materialRequests" })}</h2>
                  <label>
                    {t("resolutionNoteLabel", { ns: "materialRequests" })}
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
                        ? t("resolveSubmitting", { ns: "materialRequests" })
                        : t("resolveSubmit", { ns: "materialRequests" })}
                    </button>
                    <button type="button" onClick={() => setResolvingId(null)}>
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
    <div className="material-requests-page">
      <PageHeader title={t("title", { ns: "materialRequests" })} />

      <label className="status-filter">
        {t("statusFilterLabel", { ns: "materialRequests" })}
        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as MaterialRequestStatus | "")}
        >
          <option value="">{t("statusFilterAll", { ns: "materialRequests" })}</option>
          {MATERIAL_REQUEST_STATUSES.map((value) => (
            <option key={value} value={value}>
              {translateStatus(t, "common", "materialRequestStatus", value)}
            </option>
          ))}
        </select>
      </label>
      <HistoryFilters
        value={history}
        onChange={setHistory}
        placeholder={t("searchPlaceholder", { ns: "materialRequests" })}
        dates={(requests ?? []).map((request) => arubaDayKey(request.createdAt))}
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
          <p>{t("empty", { ns: "materialRequests" })}</p>
        ) : (
          <>
            {openRequests.length > 0 && (
              <section>
                <h2 className="section-label history-section-title">
                  {t("history.pending", { ns: "common", count: openRequests.length })}
                </h2>
                {renderList(openRequests)}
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
            {openRequests.length === 0 && pastRequests.length === 0 && <p>{t("history.noMatches", { ns: "common" })}</p>}
          </>
        ))}

      <DepositReturnsSection />
    </div>
  );
}
