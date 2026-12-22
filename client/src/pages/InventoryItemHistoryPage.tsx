import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { canManageInventory } from "../types/auth";
import type { InventoryItem, ToolAssignment, ToolAssignmentVehicle } from "../types/inventory";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function vehicleLabel(vehicle: ToolAssignmentVehicle): string {
  return `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}`;
}

function holderName(user: { name: string } | null, vehicle: ToolAssignmentVehicle | null): string {
  return user?.name ?? (vehicle ? vehicleLabel(vehicle) : "—");
}

/**
 * Historial completo de UNA herramienta individual: por donde ha pasado
 * (personas Y vehiculos), en orden cronologico -- a diferencia de
 * ToolAssignmentsPage (todas las asignaciones de TODOS los items, filtrable),
 * esta pantalla es "todo lo que le paso a ESTE item puntual" (ver pedido
 * original: "historial del producto individual").
 */
export function InventoryItemHistoryPage() {
  const { t } = useTranslation(["inventory", "toolAssignments", "common"]);
  const { user, permissions } = useAuth();
  const { itemId } = useParams<{ itemId: string }>();

  const [item, setItem] = useState<InventoryItem | null>(null);
  const [history, setHistory] = useState<ToolAssignment[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function loadHistory(id: string) {
    setIsLoading(true);
    setLoadError(null);
    try {
      // No hay GET de un solo item (mismo criterio que vehicles.routes.ts) —
      // se busca dentro de la lista completa.
      const [itemsResponse, assignmentsResponse] = await Promise.all([
        apiClient.get<{ items: InventoryItem[] }>("/inventory"),
        apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments", { params: { itemId: id } }),
      ]);
      setItem(itemsResponse.data.items.find((candidate) => candidate.id === id) ?? null);
      setHistory(assignmentsResponse.data.assignments);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    if (itemId) {
      void loadHistory(itemId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  if (!user || !itemId) {
    return null;
  }

  if (!canManageInventory(user.role, permissions)) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="inventory-item-history-page">
      <PageHeader
        title={item ? item.name : t("historyTitle", { ns: "inventory" })}
        back={{ to: "/inventory", label: t("title", { ns: "inventory" }) }}
      />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading &&
        !loadError &&
        history &&
        (history.length === 0 ? (
          <p>{t("historyEmpty", { ns: "inventory" })}</p>
        ) : (
          <ul className="card-list">
            {history.map((assignment) => (
              <li key={assignment.id} className="card">
                <div className="card-header">
                  <span className="card-title">{holderName(assignment.user, assignment.vehicle)}</span>
                  <span className={assignment.returnedAt ? "status-badge status-badge--muted" : "status-badge"}>
                    {assignment.returnedAt
                      ? t("statusReturned", { ns: "toolAssignments" })
                      : t("statusActive", { ns: "toolAssignments" })}
                  </span>
                </div>
                <span className="card-meta">
                  {t("assignedAtLabel", { ns: "toolAssignments" })}: {formatDateTime(assignment.assignedAt)}
                </span>
                {assignment.returnedAt && (
                  <span className="card-meta">
                    {t("returnedAtLabel", { ns: "toolAssignments" })}: {formatDateTime(assignment.returnedAt)}
                  </span>
                )}
                {assignment.condition && <p className="card-description">{assignment.condition}</p>}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
