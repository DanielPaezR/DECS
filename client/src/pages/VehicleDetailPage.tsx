import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { VehicleMaterialsReadOnly } from "../components/VehicleMaterialsReadOnly";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isManagerRole, canManageInventory } from "../types/auth";
import type { User } from "../types/auth";
import type { ToolAssignment, ToolAssignmentVehicle } from "../types/inventory";
import type { FuelLog, Vehicle, VehicleIncidentReport } from "../types/vehicle";
import { formatCurrency } from "../utils/formatCurrency";

function vehicleLabel(vehicle: ToolAssignmentVehicle): string {
  return `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}`;
}

function holderName(user: { name: string } | null, vehicle: ToolAssignmentVehicle | null): string {
  return user?.name ?? (vehicle ? vehicleLabel(vehicle) : "—");
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function VehicleDetailPage() {
  const { t } = useTranslation(["vehicles", "common"]);
  const { user, permissions } = useAuth();
  const { vehicleId } = useParams<{ vehicleId: string }>();

  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fuelLogs, setFuelLogs] = useState<FuelLog[] | null>(null);
  const [isLoadingFuelLogs, setIsLoadingFuelLogs] = useState(true);
  const [fuelLogsError, setFuelLogsError] = useState<string | null>(null);

  const [incidents, setIncidents] = useState<VehicleIncidentReport[] | null>(null);
  const [isLoadingIncidents, setIsLoadingIncidents] = useState(true);
  const [incidentsError, setIncidentsError] = useState<string | null>(null);

  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  // Mini-inventario movil: que herramientas estan cargadas en esta Ban.
  // Cola INVENTORY_ROLES-only (ver tool-assignments.routes.ts) -- un
  // SUPERVISOR puede ver esta pagina (isManagerRole) pero no esta seccion.
  const [inventory, setInventory] = useState<ToolAssignment[] | null>(null);
  const [isLoadingInventory, setIsLoadingInventory] = useState(true);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [showReturnedTools, setShowReturnedTools] = useState(false);

  const [workers, setWorkers] = useState<User[]>([]);
  const [otherVehicles, setOtherVehicles] = useState<Vehicle[]>([]);
  const [transferringAssignmentId, setTransferringAssignmentId] = useState<string | null>(null);
  const [transferTargetType, setTransferTargetType] = useState<"worker" | "vehicle">("worker");
  const [transferToUserId, setTransferToUserId] = useState("");
  const [transferToVehicleId, setTransferToVehicleId] = useState("");
  const [isTransferSubmitting, setIsTransferSubmitting] = useState(false);
  const [transferSubmitError, setTransferSubmitError] = useState<string | null>(null);

  async function loadVehicle(id: string) {
    setIsLoading(true);
    setLoadError(null);
    try {
      // No hay GET de un solo vehiculo en el backend (mismo criterio que
      // inventory.routes.ts, que tampoco lo tiene) — se busca dentro de la
      // lista completa, que ya trae assignedTo incluido.
      const response = await apiClient.get<{ vehicles: Vehicle[] }>("/vehicles");
      const found = response.data.vehicles.find((v) => v.id === id) ?? null;
      setVehicle(found);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  async function loadFuelLogs(id: string) {
    setIsLoadingFuelLogs(true);
    setFuelLogsError(null);
    try {
      const response = await apiClient.get<{ fuelLogs: FuelLog[] }>(`/vehicles/${id}/fuel-logs`);
      setFuelLogs(response.data.fuelLogs);
    } catch (error) {
      setFuelLogsError(translateApiError(t, error));
    } finally {
      setIsLoadingFuelLogs(false);
    }
  }

  async function loadIncidents(id: string) {
    setIsLoadingIncidents(true);
    setIncidentsError(null);
    try {
      const response = await apiClient.get<{ incidents: VehicleIncidentReport[] }>("/vehicles/incidents", {
        params: { vehicleId: id },
      });
      setIncidents(response.data.incidents);
    } catch (error) {
      setIncidentsError(translateApiError(t, error));
    } finally {
      setIsLoadingIncidents(false);
    }
  }

  async function loadInventory(id: string, active: boolean) {
    setIsLoadingInventory(true);
    setInventoryError(null);
    try {
      const response = await apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments", {
        params: { vehicleId: id, active },
      });
      setInventory(response.data.assignments);
    } catch (error) {
      setInventoryError(translateApiError(t, error));
    } finally {
      setIsLoadingInventory(false);
    }
  }

  async function loadTransferFormOptions() {
    try {
      const [usersResponse, vehiclesResponse] = await Promise.all([
        apiClient.get<{ users: User[] }>("/auth/users"),
        apiClient.get<{ vehicles: Vehicle[] }>("/vehicles"),
      ]);
      setWorkers(usersResponse.data.users.filter((w) => w.role === "TRABAJADOR_CAMPO" && w.isActive));
      setOtherVehicles(vehiclesResponse.data.vehicles.filter((v) => v.id !== vehicleId));
    } catch {
      // Los selects quedan vacios; no bloquea el resto de la pagina.
    }
  }

  useEffect(() => {
    if (vehicleId) {
      void loadVehicle(vehicleId);
      void loadFuelLogs(vehicleId);
      void loadIncidents(vehicleId);
      if (user && canManageInventory(user.role, permissions)) {
        void loadInventory(vehicleId, !showReturnedTools);
        void loadTransferFormOptions();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleId, showReturnedTools]);

  function openTransferForm(assignmentId: string) {
    setTransferringAssignmentId(assignmentId);
    setTransferTargetType("worker");
    setTransferToUserId("");
    setTransferToVehicleId("");
    setTransferSubmitError(null);
  }

  async function handleTransferSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transferringAssignmentId || !vehicleId) {
      return;
    }
    setTransferSubmitError(null);
    setIsTransferSubmitting(true);
    try {
      await apiClient.post(`/tool-assignments/${transferringAssignmentId}/transfer-requests`, {
        toUserId: transferTargetType === "worker" ? transferToUserId : undefined,
        toVehicleId: transferTargetType === "vehicle" ? transferToVehicleId : undefined,
      });
      setTransferringAssignmentId(null);
      await loadInventory(vehicleId, !showReturnedTools);
    } catch (error) {
      setTransferSubmitError(translateApiError(t, error));
    } finally {
      setIsTransferSubmitting(false);
    }
  }

  if (!user || !vehicleId) {
    return null;
  }

  if (!isManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  const totalFuelCost = fuelLogs?.reduce((sum, log) => sum + Number(log.cost), 0) ?? 0;

  return (
    <div className="vehicle-detail-page">
      <PageHeader
        title={vehicle ? `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}` : t("title")}
        back={{ to: "/vehicles", label: t("title") }}
      >
        {vehicle && <span className="status-badge">{translateStatus(t, "vehicles", "status", vehicle.status)}</span>}
      </PageHeader>

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading && !loadError && !vehicle && <p>{t("notFound")}</p>}

      {!isLoading && !loadError && vehicle && (
        <>
          <section>
            <h2 className="section-label">{t("detailsSection")}</h2>
            <dl className="info-grid">
              <div>
                <dt>{t("yearLabel")}</dt>
                <dd>{vehicle.year}</dd>
              </div>
              <div>
                <dt>{t("identificationNumberLabel")}</dt>
                <dd>{vehicle.identificationNumber ?? t("notSpecified")}</dd>
              </div>
              <div>
                <dt>{t("assignedToLabel")}</dt>
                <dd>{vehicle.assignedTo ? vehicle.assignedTo.name : t("unassignedOption")}</dd>
              </div>
              <div>
                <dt>{t("notesLabel")}</dt>
                <dd>{vehicle.notes ?? t("notSpecified")}</dd>
              </div>
            </dl>
          </section>

          <section>
            <h2 className="section-label">{t("fuelLogsSection")}</h2>

            {isLoadingFuelLogs && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

            {!isLoadingFuelLogs && fuelLogsError && (
              <p className="form-error" role="alert">
                {fuelLogsError}
              </p>
            )}

            {!isLoadingFuelLogs && !fuelLogsError && fuelLogs && (
              <>
                <p className="payments-total">
                  {t("totalFuelCostLabel")}: <strong>{formatCurrency(totalFuelCost)}</strong>
                </p>
                {fuelLogs.length === 0 ? (
                  <p>{t("fuelLogsEmpty")}</p>
                ) : (
                  <ul className="card-list">
                    {fuelLogs.map((log) => (
                      <li key={log.id} className="card">
                        <div className="card-header">
                          <span className="card-title">{formatCurrency(log.cost)}</span>
                          <span className="card-meta">{formatDate(log.date)}</span>
                        </div>
                        {log.liters && (
                          <span className="card-meta">
                            {t("litersLabel")}: {log.liters}
                          </span>
                        )}
                        {log.odometerReading !== null && (
                          <span className="card-meta">
                            {t("odometerLabel")}: {log.odometerReading}
                          </span>
                        )}
                        <span className="card-meta">
                          {t("recordedByLabel")}: {log.recordedBy.name}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          <section>
            <h2 className="section-label">{t("incidentsSection")}</h2>

            {isLoadingIncidents && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

            {!isLoadingIncidents && incidentsError && (
              <p className="form-error" role="alert">
                {incidentsError}
              </p>
            )}

            {!isLoadingIncidents &&
              !incidentsError &&
              incidents &&
              (incidents.length === 0 ? (
                <p>{t("incidentsEmpty")}</p>
              ) : (
                <ul className="card-list">
                  {incidents.map((incident) => (
                    <li key={incident.id} className="card">
                      <div className="card-header">
                        <span className="card-title">{translateStatus(t, "vehicles", "incidentType", incident.type)}</span>
                        <span className={`status-badge ${incident.resolvedAt ? "status-badge--success" : "status-badge--warning"}`}>
                          {incident.resolvedAt ? t("statusResolved") : t("statusPending")}
                        </span>
                      </div>
                      <span className="card-meta">{formatDateTime(incident.reportedAt)}</span>
                      <span className="card-meta">
                        {t("reportedByLabel")}: {incident.reportedBy.name}
                      </span>
                      <p className="card-description">{incident.description}</p>
                      {incident.cost && (
                        <span className="card-meta">
                          {t("costLabel")}: {formatCurrency(incident.cost)}
                        </span>
                      )}
                      {incident.photoUrl && (
                        <MediaThumb
                          url={incident.photoUrl}
                          alt={t("incidentPhotoAlt")}
                          onClick={() =>
                            setLightboxMedia({ url: incident.photoUrl as string, alt: t("incidentPhotoAlt") })
                          }
                        />
                      )}
                      {incident.resolvedAt && (
                        <p className="card-description">
                          {t("resolvedLabel")}: {formatDateTime(incident.resolvedAt)}
                          {incident.resolutionNote ? ` — ${incident.resolutionNote}` : ""}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              ))}
          </section>

          <VehicleMaterialsReadOnly vehicleId={vehicleId} />

          {canManageInventory(user.role, permissions) && (
            <section>
              <div className="page-header">
                <h2 className="section-label">{t("inventorySection")}</h2>
                <label className="status-filter">
                  <input
                    type="checkbox"
                    checked={showReturnedTools}
                    onChange={(event) => setShowReturnedTools(event.target.checked)}
                  />
                  {t("inventoryShowHistoryLabel")}
                </label>
              </div>

              {isLoadingInventory && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

              {!isLoadingInventory && inventoryError && (
                <p className="form-error" role="alert">
                  {inventoryError}
                </p>
              )}

              {!isLoadingInventory &&
                !inventoryError &&
                inventory &&
                (inventory.length === 0 ? (
                  <p>{t("inventoryEmpty")}</p>
                ) : (
                  <ul className="card-list">
                    {inventory.map((assignment) => (
                      <li key={assignment.id} className="card">
                        <div className="card-header">
                          <span className="card-title">{assignment.item.name}</span>
                          <span className={assignment.returnedAt ? "status-badge status-badge--muted" : "status-badge"}>
                            {assignment.returnedAt ? t("inventoryStatusReturned") : t("inventoryStatusActive")}
                          </span>
                        </div>
                        <span className="card-meta">
                          {t("assignedAtLabel")}: {formatDateTime(assignment.assignedAt)}
                        </span>
                        {assignment.returnedAt && (
                          <span className="card-meta">
                            {t("inventoryReturnedAtLabel")}: {formatDateTime(assignment.returnedAt)}
                          </span>
                        )}
                        {assignment.condition && <p className="card-description">{assignment.condition}</p>}

                        {assignment.pendingTransferRequest ? (
                          <p className="card-description">
                            {t("inventoryTransferPending", {
                              name: holderName(
                                assignment.pendingTransferRequest.toUser,
                                assignment.pendingTransferRequest.toVehicle,
                              ),
                            })}
                          </p>
                        ) : (
                          !assignment.returnedAt && (
                            <div className="card-actions">
                              <button type="button" onClick={() => openTransferForm(assignment.id)}>
                                {t("inventoryTransferButton")}
                              </button>
                            </div>
                          )
                        )}

                        {transferringAssignmentId === assignment.id && (
                          <form className="inline-form" onSubmit={(event) => void handleTransferSubmit(event)}>
                            <h2>{t("inventoryTransferFormTitle")}</h2>
                            <label>
                              {t("inventoryTransferTargetTypeLabel")}
                              <select
                                value={transferTargetType}
                                onChange={(event) => setTransferTargetType(event.target.value as "worker" | "vehicle")}
                              >
                                <option value="worker">{t("inventoryTransferTargetTypeWorker")}</option>
                                <option value="vehicle">{t("inventoryTransferTargetTypeVehicle")}</option>
                              </select>
                            </label>
                            {transferTargetType === "worker" ? (
                              <label>
                                {t("inventoryTransferToWorkerLabel")}
                                <select
                                  value={transferToUserId}
                                  onChange={(event) => setTransferToUserId(event.target.value)}
                                  required
                                >
                                  <option value="">{t("inventoryTransferToWorkerPlaceholder")}</option>
                                  {workers.map((worker) => (
                                    <option key={worker.id} value={worker.id}>
                                      {worker.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ) : (
                              <label>
                                {t("inventoryTransferToVehicleLabel")}
                                <select
                                  value={transferToVehicleId}
                                  onChange={(event) => setTransferToVehicleId(event.target.value)}
                                  required
                                >
                                  <option value="">{t("inventoryTransferToVehiclePlaceholder")}</option>
                                  {otherVehicles.map((otherVehicle) => (
                                    <option key={otherVehicle.id} value={otherVehicle.id}>
                                      {vehicleLabel(otherVehicle)}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                            {transferSubmitError && (
                              <p className="form-error" role="alert">
                                {transferSubmitError}
                              </p>
                            )}
                            <div className="form-actions">
                              <button type="submit" disabled={isTransferSubmitting}>
                                {isTransferSubmitting
                                  ? t("inventoryTransferSubmitting")
                                  : t("inventoryTransferSubmit")}
                              </button>
                              <button type="button" onClick={() => setTransferringAssignmentId(null)}>
                                {t("actions.cancel", { ns: "common" })}
                              </button>
                            </div>
                          </form>
                        )}
                      </li>
                    ))}
                  </ul>
                ))}
            </section>
          )}
        </>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
