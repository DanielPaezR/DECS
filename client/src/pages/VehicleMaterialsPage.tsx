import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import type { VehicleOutletContext } from "../components/VehicleLayout";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import type { User } from "../types/auth";
import type { InventoryItem, ToolAssignment, ToolAssignmentVehicle, ToolTransferRequest } from "../types/inventory";
import type { VehicleMaterialStock } from "../types/vehicleMaterial";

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

/** Pestaña "Materiales" de la Ban: todo lo que el tecnico tiene cargado
 * (herramientas y materiales, con foto y cantidad). La Ban funciona como su
 * deposito: lo que entrega el almacen se carga solo, y lo que ya tenia se
 * puede registrar a mano. */
export function VehicleMaterialsPage() {
  const { t } = useTranslation(["myVehicle", "common"]);
  const { vehicle } = useOutletContext<VehicleOutletContext>();
  const { user } = useAuth();

  const [tools, setTools] = useState<ToolAssignment[] | null>(null);
  const [stocks, setStocks] = useState<VehicleMaterialStock[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  const [catalog, setCatalog] = useState<InventoryItem[]>([]);
  const [isAddFormOpen, setIsAddFormOpen] = useState(false);
  const [addItemId, setAddItemId] = useState("");
  const [addQuantity, setAddQuantity] = useState("1");
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [coworkers, setCoworkers] = useState<User[]>([]);
  const [incomingToolRequests, setIncomingToolRequests] = useState<ToolTransferRequest[]>([]);
  const [resolvingRequestId, setResolvingRequestId] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [transferringAssignmentId, setTransferringAssignmentId] = useState<string | null>(null);
  const [transferTargetType, setTransferTargetType] = useState<"self" | "worker">("self");
  const [transferToUserId, setTransferToUserId] = useState("");
  const [isTransferSubmitting, setIsTransferSubmitting] = useState(false);
  const [transferSubmitError, setTransferSubmitError] = useState<string | null>(null);

  async function loadContents() {
    setLoadError(null);
    try {
      const [toolsRes, stockRes] = await Promise.all([
        apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments/vehicle-mine", {
          params: { vehicleId: vehicle.id },
        }),
        apiClient.get<{ stocks: VehicleMaterialStock[] }>("/vehicle-materials", { params: { vehicleId: vehicle.id } }),
      ]);
      setTools(toolsRes.data.assignments);
      setStocks(stockRes.data.stocks);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    }
  }

  async function loadIncomingToolRequests() {
    try {
      const response = await apiClient.get<{ requests: ToolTransferRequest[] }>(
        "/tool-assignments/transfer-requests/vehicle-mine",
      );
      setIncomingToolRequests(response.data.requests);
    } catch {
      // Seccion secundaria: si falla, simplemente no muestra nada.
    }
  }

  useEffect(() => {
    void loadContents();
    void loadIncomingToolRequests();
    apiClient
      .get<{ items: InventoryItem[] }>("/inventory", { params: { type: "MATERIAL" } })
      .then((response) => setCatalog(response.data.items))
      .catch(() => undefined);
    // La lista general de usuarios no esta abierta a los tecnicos (daba 403 y
    // dejaba vacio el destino): se usa la de compañeros para transferencias.
    apiClient
      .get<{ users: User[] }>("/stock/transfers/recipients")
      .then((response) => setCoworkers(response.data.users.filter((w) => w.role === "TRABAJADOR_CAMPO")))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAddError(null);
    setIsAdding(true);
    try {
      await apiClient.post("/vehicle-materials", {
        vehicleId: vehicle.id,
        itemId: addItemId,
        quantity: Number(addQuantity),
      });
      setIsAddFormOpen(false);
      setAddItemId("");
      setAddQuantity("1");
      await loadContents();
    } catch (error) {
      setAddError(translateApiError(t, error));
    } finally {
      setIsAdding(false);
    }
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
      await loadContents();
    } catch (error) {
      setTransferSubmitError(translateApiError(t, error));
    } finally {
      setIsTransferSubmitting(false);
    }
  }

  async function handleResolveToolTransfer(requestId: string, approved: boolean) {
    setResolveError(null);
    setResolvingRequestId(requestId);
    try {
      await apiClient.patch(`/tool-assignments/transfer-requests/${requestId}/resolve`, { approved });
      await Promise.all([loadContents(), loadIncomingToolRequests()]);
    } catch (error) {
      setResolveError(translateApiError(t, error));
    } finally {
      setResolvingRequestId(null);
    }
  }

  function photo(item: { name: string; photoUrl: string | null }) {
    const url = item.photoUrl;
    return url ? (
      <MediaThumb url={url} alt={item.name} onClick={() => setLightboxMedia({ url, alt: item.name })} />
    ) : null;
  }

  return (
    <div className="vehicle-materials-page">
      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      <section>
        <div className="page-header">
          <h2 className="section-label">{t("materials.materialsTitle")}</h2>
          <button type="button" onClick={() => setIsAddFormOpen((open) => !open)}>
            {t("materials.addButton")}
          </button>
        </div>

        {isAddFormOpen && (
          <form className="inline-form" onSubmit={(event) => void handleAddSubmit(event)}>
            <h2>{t("materials.addFormTitle")}</h2>
            <p className="form-hint">{t("materials.addHint")}</p>
            <label>
              {t("materials.addItemLabel")}
              <select value={addItemId} onChange={(event) => setAddItemId(event.target.value)} required>
                <option value="">{t("materials.addItemPlaceholder")}</option>
                {catalog.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.unit})
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("materials.quantityLabel")}
              <input
                type="number"
                min={1}
                step={1}
                value={addQuantity}
                onChange={(event) => setAddQuantity(event.target.value)}
                required
              />
            </label>
            {addError && (
              <p className="form-error" role="alert">
                {addError}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" disabled={isAdding}>
                {isAdding ? t("materials.adding") : t("materials.add")}
              </button>
              <button type="button" onClick={() => setIsAddFormOpen(false)}>
                {t("actions.cancel", { ns: "common" })}
              </button>
            </div>
          </form>
        )}

        {stocks === null && !loadError && <p className="page-loading">{t("loading", { ns: "common" })}</p>}
        {stocks && stocks.length === 0 && <p className="card-description">{t("materials.materialsEmpty")}</p>}
        {stocks && stocks.length > 0 && (
          <ul className="card-list">
            {stocks.map((stock) => (
              <li key={stock.id} className="card">
                {photo(stock.item)}
                <div className="card-header">
                  <span className="card-title">{stock.item.name}</span>
                  <span className="status-badge">
                    {stock.quantity} {stock.item.unit}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="section-label">{t("materials.toolsTitle")}</h2>
        {tools && tools.length === 0 && <p className="card-description">{t("materials.toolsEmpty")}</p>}
        {tools && tools.length > 0 && (
          <ul className="card-list">
            {tools.map((assignment) => (
              <li key={assignment.id} className="card">
                {photo(assignment.item)}
                <div className="card-header">
                  <span className="card-title">{assignment.item.name}</span>
                </div>
                {assignment.condition && <p className="card-description">{assignment.condition}</p>}
                {assignment.pendingTransferRequest ? (
                  <p className="card-description">
                    {t("transferPending", {
                      name: holderName(assignment.pendingTransferRequest.toUser, assignment.pendingTransferRequest.toVehicle),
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
                        <select value={transferToUserId} onChange={(event) => setTransferToUserId(event.target.value)} required>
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
      </section>

      {incomingToolRequests.length > 0 && (
        <section className="my-vehicle-transfer-requests">
          <h2 className="section-label">{t("incomingTransferRequestsTitle")}</h2>
          {resolveError && (
            <p className="form-error" role="alert">
              {resolveError}
            </p>
          )}
          <ul className="card-list">
            {incomingToolRequests.map((request) => (
              <li key={request.id} className="card">
                {photo(request.toolAssignment.item)}
                <div className="card-header">
                  <span className="card-title">{request.toolAssignment.item.name}</span>
                  <span className="status-badge">{translateStatus(t, "myTools", "transferStatus", request.status)}</span>
                </div>
                <span className="card-meta">
                  {t("transferFromLabel", { name: holderName(request.fromUser, request.fromVehicle) })}
                </span>
                <span className="card-meta">
                  {t("transferRequestedAtLabel")}: {formatDateTime(request.requestedAt)}
                </span>
                {request.status === "PENDIENTE" && (
                  <div className="card-actions">
                    <button
                      type="button"
                      onClick={() => void handleResolveToolTransfer(request.id, true)}
                      disabled={resolvingRequestId === request.id}
                    >
                      {t("transferApprove")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolveToolTransfer(request.id, false)}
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

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
