import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { TOOL_INCIDENT_TYPES } from "../types/inventory";
import type {
  MaterialRequest,
  ToolAssignment,
  ToolAssignmentVehicle,
  ToolIncidentType,
  ToolTransferRequest,
} from "../types/inventory";
import type { User } from "../types/auth";
import type { Vehicle } from "../types/vehicle";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function vehicleLabel(vehicle: ToolAssignmentVehicle): string {
  return `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}`;
}

/** El destino/origen de una transferencia es una persona O un vehiculo (la
 * Ban como mini-inventario movil) -- exactamente uno de los dos llega no-null. */
function holderName(user: { name: string } | null, vehicle: ToolAssignmentVehicle | null): string {
  return user?.name ?? (vehicle ? vehicleLabel(vehicle) : "—");
}

export function MyToolsPage() {
  const { t } = useTranslation(["myTools", "common"]);
  const { user } = useAuth();

  const [assignments, setAssignments] = useState<ToolAssignment[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [materialRequests, setMaterialRequests] = useState<MaterialRequest[] | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  const [reportingId, setReportingId] = useState<string | null>(null);
  const [incidentType, setIncidentType] = useState<ToolIncidentType>("DANIO");
  const [description, setDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());

  const [workers, setWorkers] = useState<User[]>([]);
  const [myVehicles, setMyVehicles] = useState<Vehicle[]>([]);
  const [transferringId, setTransferringId] = useState<string | null>(null);
  const [transferTargetType, setTransferTargetType] = useState<"worker" | "vehicle">("worker");
  const [transferToUserId, setTransferToUserId] = useState("");
  const [transferToVehicleId, setTransferToVehicleId] = useState("");
  const [isTransferSubmitting, setIsTransferSubmitting] = useState(false);
  const [transferSubmitError, setTransferSubmitError] = useState<string | null>(null);

  const [transferRequests, setTransferRequests] = useState<ToolTransferRequest[] | null>(null);
  const [resolvingRequestId, setResolvingRequestId] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  async function loadAssignments() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments/mine");
      setAssignments(response.data.assignments);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  async function loadMaterialRequests() {
    try {
      const response = await apiClient.get<{ requests: MaterialRequest[] }>("/material-requests/mine", {
        params: { status: "ENTREGADA" },
      });
      setMaterialRequests(response.data.requests);
    } catch {
      // La seccion de materiales recibidos simplemente no se muestra si falla;
      // el error principal de la pagina (si lo hay) ya se ve via loadError.
    }
  }

  async function loadTransferRequests() {
    try {
      const response = await apiClient.get<{ requests: ToolTransferRequest[] }>("/tool-assignments/transfer-requests/mine");
      setTransferRequests(response.data.requests);
    } catch {
      // Sin bloque de error dedicado: si falla, la seccion simplemente no
      // muestra nada, el error real (si lo hay) ya se ve via loadError.
    }
  }

  async function loadWorkers() {
    try {
      const response = await apiClient.get<{ users: User[] }>("/auth/users");
      setWorkers(response.data.users.filter((w) => w.role === "TRABAJADOR_CAMPO" && w.isActive && w.id !== user?.id));
    } catch {
      // El select de destino queda vacio; no bloquea el resto de la pagina.
    }
  }

  async function loadMyVehicles() {
    try {
      const response = await apiClient.get<{ vehicles: Vehicle[] }>("/vehicles/mine");
      setMyVehicles(response.data.vehicles);
    } catch {
      // Sin vehiculo a cargo, o fallo de red: la opcion "mi vehiculo" queda
      // vacia, no bloquea el resto de la pagina.
    }
  }

  useEffect(() => {
    void loadAssignments();
    void loadMaterialRequests();
    void loadTransferRequests();
    void loadMyVehicles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadWorkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  function openReportForm(assignmentId: string) {
    setReportingId(assignmentId);
    setIncidentType("DANIO");
    setDescription("");
    setSubmitError(null);
  }

  function openTransferForm(assignmentId: string) {
    setTransferringId(assignmentId);
    setTransferTargetType("worker");
    setTransferToUserId("");
    setTransferToVehicleId("");
    setTransferSubmitError(null);
  }

  async function handleTransferSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transferringId) {
      return;
    }
    setTransferSubmitError(null);
    setIsTransferSubmitting(true);
    try {
      await apiClient.post(`/tool-assignments/${transferringId}/transfer-requests`, {
        toUserId: transferTargetType === "worker" ? transferToUserId : undefined,
        toVehicleId: transferTargetType === "vehicle" ? transferToVehicleId : undefined,
      });
      setTransferringId(null);
      await Promise.all([loadAssignments(), loadTransferRequests()]);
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
      await Promise.all([loadAssignments(), loadTransferRequests()]);
    } catch (error) {
      setResolveError(translateApiError(t, error));
    } finally {
      setResolvingRequestId(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reportingId) {
      return;
    }
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await apiClient.post("/tool-incident-reports", {
        toolAssignmentId: reportingId,
        type: incidentType,
        description,
      });
      setReportedIds((current) => new Set(current).add(reportingId));
      setReportingId(null);
    } catch (error) {
      setSubmitError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="my-tools-page">
      <PageHeader title={t("title", { ns: "myTools" })} />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading && !loadError && assignments && (
        <section>
          <h2>{t("toolsSectionTitle", { ns: "myTools" })}</h2>
          {assignments.length === 0 ? (
            <p>{t("empty", { ns: "myTools" })}</p>
          ) : (
            <ul className="card-list">
              {assignments.map((assignment) => (
                <li key={assignment.id} className="card">
                  {assignment.item.photoUrl && (
                    <MediaThumb
                      url={assignment.item.photoUrl}
                      alt={assignment.item.name}
                      onClick={() =>
                        setLightboxMedia({ url: assignment.item.photoUrl as string, alt: assignment.item.name })
                      }
                    />
                  )}
                  <div className="card-header">
                    <span className="card-title">{assignment.item.name}</span>
                  </div>
                <span className="card-meta">
                  {t("assignedAtLabel", { ns: "myTools" })}: {formatDate(assignment.assignedAt)}
                </span>
                {assignment.condition && <p className="card-description">{assignment.condition}</p>}

                {reportedIds.has(assignment.id) && (
                  <p className="card-description">{t("reportSent", { ns: "myTools" })}</p>
                )}

                {assignment.pendingTransferRequest && (
                  <p className="card-description">
                    {t("transferPending", {
                      ns: "myTools",
                      name: holderName(
                        assignment.pendingTransferRequest.toUser,
                        assignment.pendingTransferRequest.toVehicle,
                      ),
                    })}
                  </p>
                )}

                <div className="card-actions">
                  <button type="button" onClick={() => openReportForm(assignment.id)}>
                    {t("reportButton", { ns: "myTools" })}
                  </button>
                  {!assignment.pendingTransferRequest && (
                    <button type="button" onClick={() => openTransferForm(assignment.id)}>
                      {t("transferButton", { ns: "myTools" })}
                    </button>
                  )}
                </div>

                {transferringId === assignment.id && (
                  <form className="inline-form" onSubmit={(event) => void handleTransferSubmit(event)}>
                    <h2>{t("transferFormTitle", { ns: "myTools" })}</h2>
                    {myVehicles.length > 0 && (
                      <label>
                        {t("transferTargetTypeLabel", { ns: "myTools" })}
                        <select
                          value={transferTargetType}
                          onChange={(event) => setTransferTargetType(event.target.value as "worker" | "vehicle")}
                        >
                          <option value="worker">{t("transferTargetTypeWorker", { ns: "myTools" })}</option>
                          <option value="vehicle">{t("transferTargetTypeVehicle", { ns: "myTools" })}</option>
                        </select>
                      </label>
                    )}
                    {transferTargetType === "worker" ? (
                      <label>
                        {t("transferToLabel", { ns: "myTools" })}
                        <select
                          value={transferToUserId}
                          onChange={(event) => setTransferToUserId(event.target.value)}
                          required
                        >
                          <option value="">{t("transferToPlaceholder", { ns: "myTools" })}</option>
                          {workers.map((worker) => (
                            <option key={worker.id} value={worker.id}>
                              {worker.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <label>
                        {t("transferToVehicleLabel", { ns: "myTools" })}
                        <select
                          value={transferToVehicleId}
                          onChange={(event) => setTransferToVehicleId(event.target.value)}
                          required
                        >
                          <option value="">{t("transferToVehiclePlaceholder", { ns: "myTools" })}</option>
                          {myVehicles.map((vehicle) => (
                            <option key={vehicle.id} value={vehicle.id}>
                              {vehicleLabel(vehicle)}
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
                          ? t("transferSubmitting", { ns: "myTools" })
                          : t("transferSubmit", { ns: "myTools" })}
                      </button>
                      <button type="button" onClick={() => setTransferringId(null)}>
                        {t("actions.cancel", { ns: "common" })}
                      </button>
                    </div>
                  </form>
                )}

                {reportingId === assignment.id && (
                  <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
                    <h2>{t("reportFormTitle", { ns: "myTools" })}</h2>
                    <label>
                      {t("incidentTypeLabel", { ns: "myTools" })}
                      <select value={incidentType} onChange={(event) => setIncidentType(event.target.value as ToolIncidentType)}>
                        {TOOL_INCIDENT_TYPES.map((value) => (
                          <option key={value} value={value}>
                            {translateStatus(t, "toolIncidents", "incidentType", value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("descriptionLabel", { ns: "myTools" })}
                      <textarea
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        required
                        minLength={1}
                      />
                    </label>
                    {submitError && (
                      <p className="form-error" role="alert">
                        {submitError}
                      </p>
                    )}
                    <div className="form-actions">
                      <button type="submit" disabled={isSubmitting}>
                        {isSubmitting ? t("submitting", { ns: "myTools" }) : t("submit", { ns: "myTools" })}
                      </button>
                      <button type="button" onClick={() => setReportingId(null)}>
                        {t("actions.cancel", { ns: "common" })}
                      </button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
          )}
        </section>
      )}

      {!isLoading && !loadError && materialRequests && materialRequests.length > 0 && (
        <section>
          <h2>{t("materialsSectionTitle", { ns: "myTools" })}</h2>
          <ul className="card-list">
            {materialRequests.map((materialRequest) => (
              <li key={materialRequest.id} className="card">
                {materialRequest.item?.photoUrl && (
                  <MediaThumb
                    url={materialRequest.item.photoUrl}
                    alt={materialRequest.item.name}
                    onClick={() =>
                      setLightboxMedia({ url: materialRequest.item!.photoUrl as string, alt: materialRequest.item!.name })
                    }
                  />
                )}
                <div className="card-header">
                  <span className="card-title">{materialRequest.item?.name ?? materialRequest.itemNameFreeText}</span>
                </div>
                <span className="card-meta">
                  {t("materialQuantityLabel", { ns: "myTools" })}: {materialRequest.quantity}
                </span>
                {materialRequest.resolvedAt && (
                  <span className="card-meta">
                    {t("materialDeliveredAtLabel", { ns: "myTools" })}: {formatDate(materialRequest.resolvedAt)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isLoading && !loadError && materialRequests && materialRequests.length === 0 && (
        <section>
          <h2>{t("materialsSectionTitle", { ns: "myTools" })}</h2>
          <p>{t("materialsEmpty", { ns: "myTools" })}</p>
        </section>
      )}

      {transferRequests && transferRequests.length > 0 && (
        <section className="my-tools-transfer-requests">
          <h2>{t("transferRequestsTitle", { ns: "myTools" })}</h2>

          {resolveError && (
            <p className="form-error" role="alert">
              {resolveError}
            </p>
          )}

          <ul className="card-list">
            {transferRequests.map((request) => {
              const isReceived = request.toUserId === user?.id;
              return (
                <li key={request.id} className="card">
                  <div className="card-header">
                    <span className="card-title">{request.toolAssignment.item.name}</span>
                    <span className="status-badge">
                      {translateStatus(t, "myTools", "transferStatus", request.status)}
                    </span>
                  </div>
                  <span className="card-meta">
                    {isReceived
                      ? t("transferFromLabel", { ns: "myTools", name: holderName(request.fromUser, request.fromVehicle) })
                      : t("transferToSummaryLabel", { ns: "myTools", name: holderName(request.toUser, request.toVehicle) })}
                  </span>
                  <span className="card-meta">
                    {t("transferRequestedAtLabel", { ns: "myTools" })}: {formatDateTime(request.requestedAt)}
                  </span>

                  {isReceived && request.status === "PENDIENTE" && (
                    <div className="card-actions">
                      <button
                        type="button"
                        onClick={() => void handleResolveTransfer(request.id, true)}
                        disabled={resolvingRequestId === request.id}
                      >
                        {t("transferApprove", { ns: "myTools" })}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveTransfer(request.id, false)}
                        disabled={resolvingRequestId === request.id}
                      >
                        {t("transferReject", { ns: "myTools" })}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
