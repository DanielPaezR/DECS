import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import type { User } from "../types/auth";
import type { ToolAssignment, ToolAssignmentVehicle, ToolTransferRequest } from "../types/inventory";
import { VEHICLE_INCIDENT_TYPES } from "../types/vehicle";
import type { FuelRequest, Vehicle, VehicleIncidentType } from "../types/vehicle";

function vehicleLabel(vehicle: ToolAssignmentVehicle): string {
  return `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}`;
}

function holderName(user: { name: string } | null, vehicle: ToolAssignmentVehicle | null): string {
  return user?.name ?? (vehicle ? vehicleLabel(vehicle) : "—");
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

export function MyVehiclePage() {
  const { t } = useTranslation(["myVehicle", "common"]);
  const { user } = useAuth();

  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Un tanqueo ya no se registra directo (ver vehicles.service.ts::
  // createFuelLog, ahora MANAGERS-only) -- el trabajador pide, el
  // Mercaderista completa con los datos reales al estar en el surtidor (ver
  // fuel-requests.service.ts). Se guarda por vehicleId la solicitud PENDIENTE
  // mas reciente (si hay) para ocultar el boton mientras siga sin resolver,
  // mismo criterio que pendingTransferRequest en MyToolsPage.tsx.
  const [pendingFuelRequestByVehicle, setPendingFuelRequestByVehicle] = useState<Map<string, FuelRequest>>(new Map());
  const [fuelRequestFormVehicleId, setFuelRequestFormVehicleId] = useState<string | null>(null);
  const [fuelRequestNote, setFuelRequestNote] = useState("");
  const [isSubmittingFuelRequest, setIsSubmittingFuelRequest] = useState(false);
  const [fuelRequestError, setFuelRequestError] = useState<string | null>(null);
  const [fuelRequestSentId, setFuelRequestSentId] = useState<string | null>(null);

  const [incidentFormVehicleId, setIncidentFormVehicleId] = useState<string | null>(null);
  const [incidentType, setIncidentType] = useState<VehicleIncidentType>("DANIO");
  const [incidentDescription, setIncidentDescription] = useState("");
  const [incidentCost, setIncidentCost] = useState("");
  const [incidentPhoto, setIncidentPhoto] = useState<File | null>(null);
  const [isSubmittingIncident, setIsSubmittingIncident] = useState(false);
  const [incidentError, setIncidentError] = useState<string | null>(null);
  const [incidentSuccessId, setIncidentSuccessId] = useState<string | null>(null);

  // Mini-inventario movil: que herramientas estan cargadas en cada Ban --
  // se carga una vez que se conocen los vehiculos (loadVehicles), por eso
  // vive en un Map en vez de anidado dentro de Vehicle.
  const [inventoryByVehicle, setInventoryByVehicle] = useState<Map<string, ToolAssignment[]>>(new Map());
  const [coworkers, setCoworkers] = useState<User[]>([]);
  const [incomingTransferRequests, setIncomingTransferRequests] = useState<ToolTransferRequest[]>([]);
  const [resolvingRequestId, setResolvingRequestId] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [transferringAssignmentId, setTransferringAssignmentId] = useState<string | null>(null);
  const [transferTargetType, setTransferTargetType] = useState<"self" | "worker">("self");
  const [transferToUserId, setTransferToUserId] = useState("");
  const [isTransferSubmitting, setIsTransferSubmitting] = useState(false);
  const [transferSubmitError, setTransferSubmitError] = useState<string | null>(null);

  async function loadVehicles() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ vehicles: Vehicle[] }>("/vehicles/mine");
      setVehicles(response.data.vehicles);
      await Promise.all(
        response.data.vehicles.map((vehicle) =>
          apiClient
            .get<{ assignments: ToolAssignment[] }>("/tool-assignments/vehicle-mine", {
              params: { vehicleId: vehicle.id },
            })
            .then((res) => {
              setInventoryByVehicle((current) => new Map(current).set(vehicle.id, res.data.assignments));
            })
            .catch(() => undefined),
        ),
      );
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  async function loadIncomingTransferRequests() {
    try {
      const response = await apiClient.get<{ requests: ToolTransferRequest[] }>(
        "/tool-assignments/transfer-requests/vehicle-mine",
      );
      setIncomingTransferRequests(response.data.requests);
    } catch {
      // Seccion secundaria: si falla, simplemente no muestra nada.
    }
  }

  async function loadCoworkers() {
    try {
      const response = await apiClient.get<{ users: User[] }>("/auth/users");
      setCoworkers(response.data.users.filter((w) => w.role === "TRABAJADOR_CAMPO" && w.isActive && w.id !== user?.id));
    } catch {
      // El select de destino queda vacio; no bloquea el resto de la pagina.
    }
  }

  async function loadPendingFuelRequests() {
    try {
      const response = await apiClient.get<{ requests: FuelRequest[] }>("/fuel-requests/mine", {
        params: { status: "PENDIENTE" },
      });
      setPendingFuelRequestByVehicle(new Map(response.data.requests.map((request) => [request.vehicleId, request])));
    } catch {
      // Seccion secundaria: si falla, el boton de solicitar queda visible
      // igual (el backend rechaza una segunda solicitud si ya habia una).
    }
  }

  useEffect(() => {
    void loadVehicles();
    void loadPendingFuelRequests();
    void loadIncomingTransferRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadCoworkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  function openFuelRequestForm(vehicleId: string) {
    setFuelRequestFormVehicleId(vehicleId);
    setFuelRequestNote("");
    setFuelRequestError(null);
    setFuelRequestSentId(null);
  }

  function openTransferForm(assignmentId: string) {
    setTransferringAssignmentId(assignmentId);
    setTransferTargetType("self");
    setTransferToUserId("");
    setTransferSubmitError(null);
  }

  async function handleTransferSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transferringAssignmentId || !user) {
      return;
    }
    setTransferSubmitError(null);
    setIsTransferSubmitting(true);
    try {
      await apiClient.post(`/tool-assignments/${transferringAssignmentId}/transfer-requests`, {
        toUserId: transferTargetType === "self" ? user.id : transferToUserId,
      });
      setTransferringAssignmentId(null);
      await loadVehicles();
    } catch (error) {
      setTransferSubmitError(translateApiError(t, error));
    } finally {
      setIsTransferSubmitting(false);
    }
  }

  async function handleResolveTransfer(requestId: string, approved: boolean) {
    setResolveError(null);
    setResolvingRequestId(requestId);
    try {
      await apiClient.patch(`/tool-assignments/transfer-requests/${requestId}/resolve`, { approved });
      await Promise.all([loadVehicles(), loadIncomingTransferRequests()]);
    } catch (error) {
      setResolveError(translateApiError(t, error));
    } finally {
      setResolvingRequestId(null);
    }
  }

  function openIncidentForm(vehicleId: string) {
    setIncidentFormVehicleId(vehicleId);
    setIncidentType("DANIO");
    setIncidentDescription("");
    setIncidentCost("");
    setIncidentPhoto(null);
    setIncidentError(null);
    setIncidentSuccessId(null);
  }

  async function handleFuelRequestSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fuelRequestFormVehicleId) {
      return;
    }
    setFuelRequestError(null);
    setIsSubmittingFuelRequest(true);
    try {
      const response = await apiClient.post<{ request: FuelRequest }>("/fuel-requests", {
        vehicleId: fuelRequestFormVehicleId,
        note: fuelRequestNote || undefined,
      });
      setFuelRequestSentId(fuelRequestFormVehicleId);
      setPendingFuelRequestByVehicle((current) => new Map(current).set(fuelRequestFormVehicleId, response.data.request));
      setFuelRequestFormVehicleId(null);
    } catch (error) {
      setFuelRequestError(translateApiError(t, error));
    } finally {
      setIsSubmittingFuelRequest(false);
    }
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    setIncidentPhoto(event.target.files?.[0] ?? null);
  }

  async function handleIncidentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!incidentFormVehicleId) {
      return;
    }
    setIncidentError(null);
    setIsSubmittingIncident(true);
    try {
      const formData = new FormData();
      formData.append("type", incidentType);
      formData.append("description", incidentDescription);
      if (incidentCost) {
        formData.append("cost", incidentCost);
      }
      if (incidentPhoto) {
        formData.append("photo", incidentPhoto);
      }
      await apiClient.post(`/vehicles/${incidentFormVehicleId}/incidents`, formData);
      setIncidentSuccessId(incidentFormVehicleId);
      setIncidentFormVehicleId(null);
    } catch (error) {
      setIncidentError(translateApiError(t, error));
    } finally {
      setIsSubmittingIncident(false);
    }
  }

  return (
    <div className="my-vehicle-page">
      <PageHeader title={t("title")} />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading &&
        !loadError &&
        vehicles &&
        (vehicles.length === 0 ? (
          <p>{t("empty")}</p>
        ) : (
          <ul className="card-list">
            {vehicles.map((vehicle) => (
              <li key={vehicle.id} className="card">
                <div className="card-header">
                  <span className="card-title">
                    {vehicle.plate} — {vehicle.brand} {vehicle.model}
                  </span>
                </div>
                {vehicle.notes && <p className="card-description">{vehicle.notes}</p>}

                {fuelRequestSentId === vehicle.id && <p className="card-description">{t("fuelRequestSent")}</p>}
                {incidentSuccessId === vehicle.id && <p className="card-description">{t("incidentSent")}</p>}
                {pendingFuelRequestByVehicle.has(vehicle.id) && (
                  <p className="card-description">{t("fuelRequestPending")}</p>
                )}

                <div className="card-actions">
                  {!pendingFuelRequestByVehicle.has(vehicle.id) && (
                    <button type="button" onClick={() => openFuelRequestForm(vehicle.id)}>
                      {t("requestFuelButton")}
                    </button>
                  )}
                  <button type="button" onClick={() => openIncidentForm(vehicle.id)}>
                    {t("reportButton")}
                  </button>
                </div>

                {fuelRequestFormVehicleId === vehicle.id && (
                  <form className="inline-form" onSubmit={(event) => void handleFuelRequestSubmit(event)}>
                    <h2>{t("requestFuelFormTitle")}</h2>
                    <label>
                      {t("requestNoteLabel")}
                      <input
                        value={fuelRequestNote}
                        onChange={(event) => setFuelRequestNote(event.target.value)}
                        placeholder={t("requestNotePlaceholder")}
                      />
                    </label>
                    {fuelRequestError && (
                      <p className="form-error" role="alert">
                        {fuelRequestError}
                      </p>
                    )}
                    <div className="form-actions">
                      <button type="submit" disabled={isSubmittingFuelRequest}>
                        {isSubmittingFuelRequest ? t("submitting") : t("submit")}
                      </button>
                      <button type="button" onClick={() => setFuelRequestFormVehicleId(null)}>
                        {t("actions.cancel", { ns: "common" })}
                      </button>
                    </div>
                  </form>
                )}

                {incidentFormVehicleId === vehicle.id && (
                  <form className="inline-form" onSubmit={(event) => void handleIncidentSubmit(event)}>
                    <h2>{t("reportFormTitle")}</h2>
                    <label>
                      {t("incidentTypeLabel")}
                      <select value={incidentType} onChange={(event) => setIncidentType(event.target.value as VehicleIncidentType)}>
                        {VEHICLE_INCIDENT_TYPES.map((value) => (
                          <option key={value} value={value}>
                            {translateStatus(t, "vehicles", "incidentType", value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("descriptionLabel")}
                      <textarea
                        value={incidentDescription}
                        onChange={(event) => setIncidentDescription(event.target.value)}
                        required
                        minLength={1}
                      />
                    </label>
                    <label>
                      {t("incidentCostLabel")}
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={incidentCost}
                        onChange={(event) => setIncidentCost(event.target.value)}
                        placeholder={t("incidentCostPlaceholder")}
                      />
                    </label>
                    <label>
                      {t("photoLabel")}
                      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} />
                    </label>
                    {incidentError && (
                      <p className="form-error" role="alert">
                        {incidentError}
                      </p>
                    )}
                    <div className="form-actions">
                      <button type="submit" disabled={isSubmittingIncident}>
                        {isSubmittingIncident ? t("submitting") : t("submit")}
                      </button>
                      <button type="button" onClick={() => setIncidentFormVehicleId(null)}>
                        {t("actions.cancel", { ns: "common" })}
                      </button>
                    </div>
                  </form>
                )}

                <h2 className="section-label">{t("inventorySectionTitle")}</h2>
                {(inventoryByVehicle.get(vehicle.id) ?? []).length === 0 ? (
                  <p className="card-description">{t("inventoryEmpty")}</p>
                ) : (
                  <ul className="card-list">
                    {(inventoryByVehicle.get(vehicle.id) ?? []).map((assignment) => (
                      <li key={assignment.id} className="card">
                        <div className="card-header">
                          <span className="card-title">{assignment.item.name}</span>
                        </div>
                        {assignment.condition && <p className="card-description">{assignment.condition}</p>}
                        {assignment.pendingTransferRequest ? (
                          <p className="card-description">
                            {t("transferPending", {
                              name: holderName(
                                assignment.pendingTransferRequest.toUser,
                                assignment.pendingTransferRequest.toVehicle,
                              ),
                            })}
                          </p>
                        ) : (
                          <div className="card-actions">
                            <button type="button" onClick={() => openTransferForm(assignment.id)}>
                              {t("takeOutButton")}
                            </button>
                          </div>
                        )}

                        {transferringAssignmentId === assignment.id && (
                          <form className="inline-form" onSubmit={(event) => void handleTransferSubmit(event)}>
                            <h2>{t("takeOutFormTitle")}</h2>
                            <label>
                              {t("transferTargetTypeLabel")}
                              <select
                                value={transferTargetType}
                                onChange={(event) => setTransferTargetType(event.target.value as "self" | "worker")}
                              >
                                <option value="self">{t("transferTargetTypeSelf")}</option>
                                <option value="worker">{t("transferTargetTypeWorker")}</option>
                              </select>
                            </label>
                            {transferTargetType === "worker" && (
                              <label>
                                {t("transferToLabel")}
                                <select
                                  value={transferToUserId}
                                  onChange={(event) => setTransferToUserId(event.target.value)}
                                  required
                                >
                                  <option value="">{t("transferToPlaceholder")}</option>
                                  {coworkers.map((worker) => (
                                    <option key={worker.id} value={worker.id}>
                                      {worker.name}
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
                                {isTransferSubmitting ? t("submitting") : t("submit")}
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
                )}
              </li>
            ))}
          </ul>
        ))}

      {incomingTransferRequests.length > 0 && (
        <section className="my-vehicle-transfer-requests">
          <h2>{t("incomingTransferRequestsTitle")}</h2>

          {resolveError && (
            <p className="form-error" role="alert">
              {resolveError}
            </p>
          )}

          <ul className="card-list">
            {incomingTransferRequests.map((request) => (
              <li key={request.id} className="card">
                <div className="card-header">
                  <span className="card-title">{request.toolAssignment.item.name}</span>
                  <span className="status-badge">
                    {translateStatus(t, "myTools", "transferStatus", request.status)}
                  </span>
                </div>
                <span className="card-meta">
                  {t("transferFromLabel", { name: holderName(request.fromUser, request.fromVehicle) })}
                </span>
                <span className="card-meta">
                  {t("transferToVehicleLabel")}: {request.toVehicle ? vehicleLabel(request.toVehicle) : "—"}
                </span>
                <span className="card-meta">
                  {t("transferRequestedAtLabel")}: {formatDateTime(request.requestedAt)}
                </span>

                {request.status === "PENDIENTE" && (
                  <div className="card-actions">
                    <button
                      type="button"
                      onClick={() => void handleResolveTransfer(request.id, true)}
                      disabled={resolvingRequestId === request.id}
                    >
                      {t("transferApprove")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolveTransfer(request.id, false)}
                      disabled={resolvingRequestId === request.id}
                    >
                      {t("transferReject")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
