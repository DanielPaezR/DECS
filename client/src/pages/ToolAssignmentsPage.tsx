import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { canManageInventory } from "../types/auth";
import type { User } from "../types/auth";
import type { InventoryItem, ToolAssignment, ToolAssignmentVehicle } from "../types/inventory";
import type { Vehicle } from "../types/vehicle";
import { shortPersonName } from "../utils/personName";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function vehicleLabel(vehicle: ToolAssignmentVehicle): string {
  return `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}`;
}

/** El holder de una asignacion (o el destino de una transferencia pendiente)
 * es una persona O un vehiculo (la Ban como mini-inventario movil) --
 * exactamente uno de los dos llega no-null. */
function holderName(user: { name: string } | null, vehicle: ToolAssignmentVehicle | null): string {
  return user ? shortPersonName(user.name) : vehicle ? vehicleLabel(vehicle) : "—";
}

export function ToolAssignmentsPage() {
  const { t } = useTranslation(["toolAssignments", "common"]);
  const { user, permissions } = useAuth();

  const [assignments, setAssignments] = useState<ToolAssignment[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showActiveOnly, setShowActiveOnly] = useState(true);

  const [tools, setTools] = useState<InventoryItem[]>([]);
  const [workers, setWorkers] = useState<User[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [itemId, setItemId] = useState("");
  const [targetType, setTargetType] = useState<"worker" | "vehicle">("worker");
  const [userId, setUserId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [condition, setCondition] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [returningId, setReturningId] = useState<string | null>(null);
  const [returnError, setReturnError] = useState<string | null>(null);

  async function loadAssignments() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments", {
        params: showActiveOnly ? { active: true } : undefined,
      });
      setAssignments(response.data.assignments);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  async function loadFormOptions() {
    try {
      const [itemsResponse, usersResponse, vehiclesResponse] = await Promise.all([
        apiClient.get<{ items: InventoryItem[] }>("/inventory", { params: { type: "HERRAMIENTA" } }),
        apiClient.get<{ users: User[] }>("/auth/users"),
        apiClient.get<{ vehicles: Vehicle[] }>("/vehicles"),
      ]);
      setTools(itemsResponse.data.items);
      setWorkers(usersResponse.data.users.filter((u) => u.role === "TRABAJADOR_CAMPO" && u.isActive));
      setVehicles(vehiclesResponse.data.vehicles);
    } catch {
      // Los selects quedan vacios; el error real (si lo hay) ya se muestra via loadError.
    }
  }

  useEffect(() => {
    void loadAssignments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showActiveOnly]);

  useEffect(() => {
    void loadFormOptions();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setIsSubmitting(true);
    try {
      await apiClient.post("/tool-assignments", {
        itemId,
        userId: targetType === "worker" ? userId : undefined,
        vehicleId: targetType === "vehicle" ? vehicleId : undefined,
        condition: condition || undefined,
      });
      setItemId("");
      setUserId("");
      setVehicleId("");
      setCondition("");
      setIsFormOpen(false);
      await loadAssignments();
    } catch (error) {
      setFormError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleReturn(assignmentId: string) {
    setReturnError(null);
    setReturningId(assignmentId);
    try {
      await apiClient.patch(`/tool-assignments/${assignmentId}/return`);
      await loadAssignments();
    } catch (error) {
      setReturnError(translateApiError(t, error));
    } finally {
      setReturningId(null);
    }
  }

  if (!user) {
    return null;
  }

  // Solo Mercaderista/Jefe (ver tool-assignments.routes.ts).
  if (!canManageInventory(user.role, permissions)) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="tool-assignments-page">
      <PageHeader title={t("title", { ns: "toolAssignments" })}>
        <button type="button" onClick={() => setIsFormOpen((open) => !open)}>
          {t("createButton", { ns: "toolAssignments" })}
        </button>
      </PageHeader>

      <label className="status-filter">
        <input type="checkbox" checked={showActiveOnly} onChange={(event) => setShowActiveOnly(event.target.checked)} />
        {t("activeOnlyLabel", { ns: "toolAssignments" })}
      </label>

      {isFormOpen && (
        <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
          <h2>{t("createFormTitle", { ns: "toolAssignments" })}</h2>
          <label>
            {t("itemLabel", { ns: "toolAssignments" })}
            <select value={itemId} onChange={(event) => setItemId(event.target.value)} required>
              <option value="">{t("itemPlaceholder", { ns: "toolAssignments" })}</option>
              {tools.map((tool) => (
                <option key={tool.id} value={tool.id} disabled={tool.stockQuantity < 1}>
                  {tool.name} ({t("stockAvailable", { ns: "toolAssignments", count: tool.stockQuantity })})
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("targetTypeLabel", { ns: "toolAssignments" })}
            <select
              value={targetType}
              onChange={(event) => setTargetType(event.target.value as "worker" | "vehicle")}
            >
              <option value="worker">{t("targetTypeWorker", { ns: "toolAssignments" })}</option>
              <option value="vehicle">{t("targetTypeVehicle", { ns: "toolAssignments" })}</option>
            </select>
          </label>
          {targetType === "worker" ? (
            <label>
              {t("workerLabel", { ns: "toolAssignments" })}
              <select value={userId} onChange={(event) => setUserId(event.target.value)} required>
                <option value="">{t("workerPlaceholder", { ns: "toolAssignments" })}</option>
                {workers.map((worker) => (
                  <option key={worker.id} value={worker.id}>
                    {worker.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              {t("vehicleLabel", { ns: "toolAssignments" })}
              <select value={vehicleId} onChange={(event) => setVehicleId(event.target.value)} required>
                <option value="">{t("vehiclePlaceholder", { ns: "toolAssignments" })}</option>
                {vehicles.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicleLabel(vehicle)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t("conditionLabel", { ns: "toolAssignments" })}
            <textarea value={condition} onChange={(event) => setCondition(event.target.value)} />
          </label>
          {formError && (
            <p className="form-error" role="alert">
              {formError}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t("saving", { ns: "toolAssignments" }) : t("save", { ns: "toolAssignments" })}
            </button>
            <button type="button" onClick={() => setIsFormOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </form>
      )}

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {returnError && (
        <p className="form-error" role="alert">
          {returnError}
        </p>
      )}

      {!isLoading &&
        !loadError &&
        assignments &&
        (assignments.length === 0 ? (
          <p>{t("empty", { ns: "toolAssignments" })}</p>
        ) : (
          <ul className="card-list">
            {assignments.map((assignment) => (
              <li key={assignment.id} className="card">
                <div className="card-header">
                  <span className="card-title">{assignment.item.name}</span>
                  <span className={assignment.returnedAt ? "status-badge status-badge--muted" : "status-badge"}>
                    {assignment.returnedAt
                      ? t("statusReturned", { ns: "toolAssignments" })
                      : t("statusActive", { ns: "toolAssignments" })}
                  </span>
                </div>
                <span className="card-meta">
                  {t("holderLabel", { ns: "toolAssignments" })}: {holderName(assignment.user, assignment.vehicle)}
                </span>
                <span className="card-meta">
                  {t("assignedAtLabel", { ns: "toolAssignments" })}: {formatDateTime(assignment.assignedAt)}
                </span>
                {assignment.returnedAt && (
                  <span className="card-meta">
                    {t("returnedAtLabel", { ns: "toolAssignments" })}: {formatDateTime(assignment.returnedAt)}
                  </span>
                )}
                {assignment.condition && <p className="card-description">{assignment.condition}</p>}

                {assignment.pendingTransferRequest && (
                  <span className="status-badge status-badge--warning status-badge--wrap">
                    {t("pendingTransferBadge", {
                      ns: "toolAssignments",
                      name: holderName(
                        assignment.pendingTransferRequest.toUser,
                        assignment.pendingTransferRequest.toVehicle,
                      ),
                    })}
                  </span>
                )}

                {!assignment.returnedAt && (
                  <div className="card-actions">
                    <button
                      type="button"
                      onClick={() => void handleReturn(assignment.id)}
                      disabled={returningId === assignment.id}
                    >
                      {returningId === assignment.id
                        ? t("returning", { ns: "toolAssignments" })
                        : t("returnButton", { ns: "toolAssignments" })}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
