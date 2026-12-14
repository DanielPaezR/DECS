import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Inbox, Package, Send, Wrench } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { reportLocation } from "../utils/reportLocation";
import { translateStatus } from "../i18n/statusLabel";
import { TOOL_INCIDENT_TYPES } from "../types/inventory";
import type { ToolAssignment, ToolIncidentType, ToolTransferRequest } from "../types/inventory";
import type { User } from "../types/auth";
import type { Delivery, MyStock, StockRow, UserMaterialTransfer } from "../types/stock";
import type { Vehicle } from "../types/vehicle";
import { InventorySearchBar } from "./InventorySearchBar";
import { KebabMenu } from "./KebabMenu";
import { MediaFilePreview } from "./MediaFilePreview";
import { MediaLightbox } from "./MediaLightbox";
import type { LightboxMedia } from "./MediaLightbox";
import { MediaThumb } from "./MediaThumb";
import { requestAlertsRefresh } from "../types/alerts";

/** Suma por material lo que el tecnico tiene a su nombre y en sus Bans: para
 * el es un solo inventario ("su Ban"). */
function mergeStock(stock: MyStock): StockRow[] {
  const byItem = new Map<string, StockRow>();
  for (const row of [...stock.personal, ...stock.vehicles.flatMap((vehicle) => vehicle.stock)]) {
    const existing = byItem.get(row.itemId);
    byItem.set(row.itemId, existing ? { ...existing, quantity: existing.quantity + row.quantity } : { ...row, id: row.itemId });
  }
  return [...byItem.values()].filter((row) => row.quantity > 0);
}

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

type Action =
  | { kind: "materialTransfer" | "materialReturn"; row: StockRow }
  | { kind: "toolTransfer" | "toolReturn" | "toolReport"; tool: ToolAssignment };

type Filter = "" | "MATERIAL" | "HERRAMIENTA";

/** "Mi vehículo → Materiales": el inventario del tecnico (su Ban). Arriba lo
 * que tiene que aceptar (envios del Deposito, pases de compañeros); abajo sus
 * materiales y herramientas con buscador, filtro y los tres puntos para
 * Transferir a otro tecnico o Devolver al Deposito. Nada se mueve hasta que
 * quien recibe lo acepta. */
export function VanInventory() {
  const { t } = useTranslation(["myVehicle", "myTools", "stock", "toolIncidents", "common"]);
  const { user } = useAuth();

  const [stock, setStock] = useState<MyStock | null>(null);
  const [tools, setTools] = useState<ToolAssignment[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [materialTransfers, setMaterialTransfers] = useState<UserMaterialTransfer[]>([]);
  const [toolRequests, setToolRequests] = useState<ToolTransferRequest[]>([]);
  const [pendingTools, setPendingTools] = useState<ToolAssignment[]>([]);
  const [coworkers, setCoworkers] = useState<Pick<User, "id" | "name" | "role">[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("");

  const [action, setAction] = useState<Action | null>(null);
  const [toUserId, setToUserId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [incidentType, setIncidentType] = useState<ToolIncidentType>("DANIO");
  const [reportPhoto, setReportPhoto] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [stockRes, toolsRes, vehiclesRes, deliveriesRes, transfersRes, toolReqRes, vanToolReqRes] = await Promise.all([
        apiClient.get<MyStock>("/stock/mine"),
        apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments/mine"),
        apiClient.get<{ vehicles: Vehicle[] }>("/vehicles/mine").catch(() => ({ data: { vehicles: [] as Vehicle[] } })),
        apiClient.get<{ deliveries: Delivery[] }>("/stock/deliveries/mine").catch(() => ({ data: { deliveries: [] as Delivery[] } })),
        apiClient.get<{ transfers: UserMaterialTransfer[] }>("/stock/transfers/mine"),
        apiClient.get<{ requests: ToolTransferRequest[] }>("/tool-assignments/transfer-requests/mine"),
        apiClient
          .get<{ requests: ToolTransferRequest[] }>("/tool-assignments/transfer-requests/vehicle-mine")
          .catch(() => ({ data: { requests: [] as ToolTransferRequest[] } })),
      ]);
      const vanTools = await Promise.all(
        vehiclesRes.data.vehicles.map((vehicle) =>
          apiClient
            .get<{ assignments: ToolAssignment[] }>("/tool-assignments/vehicle-mine", { params: { vehicleId: vehicle.id } })
            .then((response) => response.data.assignments)
            .catch(() => [] as ToolAssignment[]),
        ),
      );
      const seenTools = new Set<string>();
      setTools(
        [...toolsRes.data.assignments, ...vanTools.flat()].filter((tool) =>
          seenTools.has(tool.id) ? false : (seenTools.add(tool.id), true),
        ),
      );
      const seenRequests = new Set<string>();
      setToolRequests(
        [...toolReqRes.data.requests, ...vanToolReqRes.data.requests].filter((request) =>
          seenRequests.has(request.id) ? false : (seenRequests.add(request.id), true),
        ),
      );
      apiClient
        .get<{ assignments: ToolAssignment[] }>("/tool-assignments/pending-mine")
        .then((response) => setPendingTools(response.data.assignments))
        .catch(() => setPendingTools([]));
      setStock(stockRes.data);
      setVehicles(vehiclesRes.data.vehicles);
      setDeliveries(deliveriesRes.data.deliveries);
      setMaterialTransfers(transfersRes.data.transfers);
      setLoadError(null);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
    apiClient
      .get<{ users: Pick<User, "id" | "name" | "role">[] }>("/stock/transfers/recipients")
      .then((response) => setCoworkers(response.data.users))
      .catch(() => undefined);
  }, [load]);

  const myVehicleIds = new Set(vehicles.map((vehicle) => vehicle.id));
  const isMine = (userId: string | null, vehicleId: string | null) =>
    (userId !== null && userId === user?.id) || (vehicleId !== null && myVehicleIds.has(vehicleId));

  // ---- Por aceptar ----
  const deliveryBatches = Object.values(
    deliveries.reduce<Record<string, Delivery[]>>((groups, delivery) => {
      (groups[delivery.batchId] ??= []).push(delivery);
      return groups;
    }, {}),
  );
  const incomingMaterials = materialTransfers.filter(
    (transfer) => transfer.status === "PENDIENTE" && transfer.toUser?.id === user?.id,
  );
  const incomingTools = toolRequests.filter(
    (request) => request.status === "PENDIENTE" && isMine(request.toUserId, request.toVehicleId),
  );
  const toAcceptCount = deliveryBatches.length + pendingTools.length + incomingMaterials.length + incomingTools.length;

  // ---- Enviados, esperando respuesta ----
  const outgoingMaterials = materialTransfers.filter(
    (transfer) => transfer.status === "PENDIENTE" && transfer.fromUser.id === user?.id,
  );
  const outgoingTools = toolRequests.filter(
    (request) => request.status === "PENDIENTE" && isMine(request.fromUserId, request.fromVehicleId),
  );

  async function resolve(key: string, call: () => Promise<unknown>) {
    setResolveError(null);
    setResolvingKey(key);
    try {
      await call();
      reportLocation(user?.id, "INVENTARIO");
      requestAlertsRefresh();
      await load();
    } catch (error) {
      setResolveError(translateApiError(t, error));
    } finally {
      setResolvingKey(null);
    }
  }

  // ---- Inventario ----
  const needle = normalize(search.trim());
  const matches = (name: string) => !needle || normalize(name).includes(needle);
  const materials = stock
    ? mergeStock(stock)
        .filter((row) => filter !== "HERRAMIENTA" && matches(row.item.name))
        .sort((a, b) => a.item.name.localeCompare(b.item.name))
    : [];
  const shownTools = tools
    .filter((tool) => filter !== "MATERIAL" && matches(tool.item.name))
    .sort((a, b) => a.item.name.localeCompare(b.item.name));

  function openAction(next: Action) {
    setAction(next);
    setToUserId("");
    setQuantity("1");
    setNote("");
    setIncidentType("DANIO");
    setReportPhoto(null);
    setActionError(null);
    setNotice(null);
  }

  async function handleActionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action) {
      return;
    }
    setActionError(null);
    setIsSubmitting(true);
    try {
      if (action.kind === "materialTransfer" || action.kind === "materialReturn") {
        await apiClient.post("/stock/transfers", {
          ...(action.kind === "materialTransfer" ? { toUserId } : { toDeposit: true }),
          itemId: action.row.itemId,
          quantity: Number(quantity),
          note: note || undefined,
        });
      } else if (action.kind === "toolReport") {
        if (incidentType === "DANIO" && !reportPhoto) {
          setActionError(t("van.photoRequired", { ns: "myVehicle" }));
          return;
        }
        const formData = new FormData();
        formData.append("toolAssignmentId", action.tool.id);
        formData.append("type", incidentType);
        formData.append("description", note);
        if (reportPhoto) {
          formData.append("photo", reportPhoto);
        }
        await apiClient.post("/tool-incident-reports", formData);
      } else if ("tool" in action) {
        await apiClient.post(`/tool-assignments/${action.tool.id}/transfer-requests`, {
          ...(action.kind === "toolTransfer" ? { toUserId } : { toDeposit: true }),
        });
      }
      setNotice(
        action.kind === "toolReport"
          ? t("myTools:reportSent")
          : action.kind === "materialReturn" || action.kind === "toolReturn"
            ? t("van.returnSent", { ns: "myVehicle" })
            : t("van.transferSent", { ns: "myVehicle" }),
      );
      setAction(null);
      await load();
    } catch (error) {
      setActionError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  const actionName = action ? ("row" in action ? action.row.item.name : action.tool.item.name) : "";
  const actionMax = action && "row" in action ? action.row.quantity : undefined;

  function photo(url: string | null, name: string, fallback: string) {
    return url ? (
      <MediaThumb url={url} alt={name} onClick={() => setLightboxMedia({ url, alt: name })} />
    ) : (
      <div className="inventory-tile__placeholder" aria-hidden="true">
        {fallback}
      </div>
    );
  }

  return (
    <div className="van-inventory">
      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {toAcceptCount > 0 && (
        <section className="van-inbox">
          <h2 className="van-inbox__title">
            <Inbox size={18} aria-hidden="true" /> {t("van.toAccept", { ns: "myVehicle", count: toAcceptCount })}
          </h2>
          {resolveError && (
            <p className="form-error" role="alert">
              {resolveError}
            </p>
          )}
          <ul className="card-list">
            {deliveryBatches.map((batch) => (
              <li key={batch[0].batchId} className="card van-inbox__card">
                <span className="card-title">{t("van.fromDeposit", { ns: "myVehicle", name: batch[0].deliveredBy.name })}</span>
                <ul className="request-lines">
                  {batch.map((line) => (
                    <li key={line.id}>
                      {line.quantity} {line.item.unit} — {line.item.name}
                    </li>
                  ))}
                </ul>
                {batch[0].project && (
                  <span className="card-meta">{t("van.forProject", { ns: "myVehicle", name: batch[0].project.name })}</span>
                )}
                {batch[0].note && <p className="card-description">{batch[0].note}</p>}
                <div className="card-actions">
                  <button
                    type="button"
                    className="van-inbox__accept"
                    disabled={resolvingKey === batch[0].batchId}
                    onClick={() =>
                      void resolve(batch[0].batchId, () =>
                        apiClient.patch(`/stock/deliveries/batches/${batch[0].batchId}/resolve`, { approved: true }),
                      )
                    }
                  >
                    {t("van.accept", { ns: "myVehicle" })}
                  </button>
                  <button
                    type="button"
                    disabled={resolvingKey === batch[0].batchId}
                    onClick={() =>
                      void resolve(batch[0].batchId, () =>
                        apiClient.patch(`/stock/deliveries/batches/${batch[0].batchId}/resolve`, { approved: false }),
                      )
                    }
                  >
                    {t("van.reject", { ns: "myVehicle" })}
                  </button>
                </div>
              </li>
            ))}
            {pendingTools.map((tool) => (
              <li key={tool.id} className="card van-inbox__card">
                <span className="card-title">
                  <Wrench size={16} aria-hidden="true" /> {tool.item.name}
                </span>
                <span className="card-meta">{t("van.toolFromDeposit", { ns: "myVehicle" })}</span>
                {tool.condition && <p className="card-description">{tool.condition}</p>}
                <div className="card-actions">
                  <button
                    type="button"
                    className="van-inbox__accept"
                    disabled={resolvingKey === tool.id}
                    onClick={() => void resolve(tool.id, () => apiClient.patch(`/tool-assignments/${tool.id}/accept`, { approved: true }))}
                  >
                    {t("van.accept", { ns: "myVehicle" })}
                  </button>
                  <button
                    type="button"
                    disabled={resolvingKey === tool.id}
                    onClick={() => void resolve(tool.id, () => apiClient.patch(`/tool-assignments/${tool.id}/accept`, { approved: false }))}
                  >
                    {t("van.reject", { ns: "myVehicle" })}
                  </button>
                </div>
              </li>
            ))}
            {incomingMaterials.map((transfer) => (
              <li key={transfer.id} className="card van-inbox__card">
                <span className="card-title">
                  {transfer.quantity} {transfer.item.unit} — {transfer.item.name}
                </span>
                <span className="card-meta">{t("van.fromCoworker", { ns: "myVehicle", name: transfer.fromUser.name })}</span>
                {transfer.note && <p className="card-description">{transfer.note}</p>}
                <div className="card-actions">
                  <button
                    type="button"
                    className="van-inbox__accept"
                    disabled={resolvingKey === transfer.id}
                    onClick={() =>
                      void resolve(transfer.id, () => apiClient.patch(`/stock/transfers/${transfer.id}/resolve`, { approved: true }))
                    }
                  >
                    {t("van.accept", { ns: "myVehicle" })}
                  </button>
                  <button
                    type="button"
                    disabled={resolvingKey === transfer.id}
                    onClick={() =>
                      void resolve(transfer.id, () => apiClient.patch(`/stock/transfers/${transfer.id}/resolve`, { approved: false }))
                    }
                  >
                    {t("van.reject", { ns: "myVehicle" })}
                  </button>
                </div>
              </li>
            ))}
            {incomingTools.map((request) => (
              <li key={request.id} className="card van-inbox__card">
                <span className="card-title">
                  <Wrench size={16} aria-hidden="true" /> {request.toolAssignment.item.name}
                </span>
                <span className="card-meta">
                  {t("van.fromCoworker", {
                    ns: "myVehicle",
                    name: request.fromUser?.name ?? request.fromVehicle?.plate ?? t("myTools:depositName"),
                  })}
                </span>
                <div className="card-actions">
                  <button
                    type="button"
                    className="van-inbox__accept"
                    disabled={resolvingKey === request.id}
                    onClick={() =>
                      void resolve(request.id, () =>
                        apiClient.patch(`/tool-assignments/transfer-requests/${request.id}/resolve`, { approved: true }),
                      )
                    }
                  >
                    {t("van.accept", { ns: "myVehicle" })}
                  </button>
                  <button
                    type="button"
                    disabled={resolvingKey === request.id}
                    onClick={() =>
                      void resolve(request.id, () =>
                        apiClient.patch(`/tool-assignments/transfer-requests/${request.id}/resolve`, { approved: false }),
                      )
                    }
                  >
                    {t("van.reject", { ns: "myVehicle" })}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {notice && <p className="form-success">{notice}</p>}

      {(outgoingMaterials.length > 0 || outgoingTools.length > 0) && (
        <details className="project-detail-accordion van-outgoing">
          <summary>
            <Send size={14} aria-hidden="true" />{" "}
            {t("van.waiting", { ns: "myVehicle", count: outgoingMaterials.length + outgoingTools.length })}
          </summary>
          <ul className="request-lines">
            {outgoingMaterials.map((transfer) => (
              <li key={transfer.id} className="van-outgoing__line">
                <span>
                  {transfer.quantity} {transfer.item.unit} — {transfer.item.name} →{" "}
                  {transfer.toUser?.name ?? t("myTools:depositName")}
                </span>
                <button
                  type="button"
                  disabled={resolvingKey === transfer.id}
                  onClick={() =>
                    void resolve(transfer.id, () => apiClient.patch(`/stock/transfers/${transfer.id}/resolve`, { approved: false }))
                  }
                >
                  {t("van.cancel", { ns: "myVehicle" })}
                </button>
              </li>
            ))}
            {outgoingTools.map((request) => (
              <li key={request.id} className="van-outgoing__line">
                <span>
                  {request.toolAssignment.item.name} →{" "}
                  {request.toUser?.name ?? request.toVehicle?.plate ?? t("myTools:depositName")}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <InventorySearchBar
        value={search}
        onChange={setSearch}
        placeholder={t("van.search", { ns: "myVehicle" })}
        filterValue={filter}
        onFilterChange={(value) => setFilter(value as Filter)}
        filterLabel={t("van.filter", { ns: "myVehicle" })}
        filterOptions={[
          { value: "", label: t("van.filterAll", { ns: "myVehicle" }) },
          { value: "MATERIAL", label: t("van.filterMaterials", { ns: "myVehicle" }) },
          { value: "HERRAMIENTA", label: t("van.filterTools", { ns: "myVehicle" }) },
        ]}
      />

      {filter !== "HERRAMIENTA" && (
        <section>
          <h2 className="section-label">
            <Package size={14} aria-hidden="true" /> {t("van.materials", { ns: "myVehicle", count: materials.length })}
          </h2>
          {stock && materials.length === 0 ? (
            <p className="form-hint">{t("van.noMaterials", { ns: "myVehicle" })}</p>
          ) : (
            <ul className="inventory-grid">
              {materials.map((row) => (
                <li key={row.itemId} className="inventory-tile">
                  {photo(row.item.photoUrl, row.item.name, "📦")}
                  <span className="inventory-tile__name">{row.item.name}</span>
                  <div className="inventory-tile__facts">
                    <span>
                      {row.quantity} {row.item.unit}
                    </span>
                  </div>
                  <KebabMenu
                    className="inventory-tile__menu"
                    label={row.item.name}
                    items={[
                      {
                        key: "transfer",
                        label: t("van.transfer", { ns: "myVehicle" }),
                        onSelect: () => openAction({ kind: "materialTransfer", row }),
                      },
                      {
                        key: "return",
                        label: t("van.return", { ns: "myVehicle" }),
                        onSelect: () => openAction({ kind: "materialReturn", row }),
                      },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {filter !== "MATERIAL" && (
        <section>
          <h2 className="section-label">
            <Wrench size={14} aria-hidden="true" /> {t("van.tools", { ns: "myVehicle", count: shownTools.length })}
          </h2>
          {shownTools.length === 0 ? (
            <p className="form-hint">{t("van.noTools", { ns: "myVehicle" })}</p>
          ) : (
            <ul className="inventory-grid">
              {shownTools.map((tool) => (
                <li key={tool.id} className="inventory-tile">
                  {photo(tool.item.photoUrl, tool.item.name, "🛠️")}
                  <span className="inventory-tile__name">{tool.item.name}</span>
                  {tool.pendingTransferRequest && (
                    <span className="status-badge status-badge--warning">{t("van.pending", { ns: "myVehicle" })}</span>
                  )}
                  <KebabMenu
                    className="inventory-tile__menu"
                    label={tool.item.name}
                    items={[
                      ...(tool.pendingTransferRequest
                        ? []
                        : [
                            {
                              key: "transfer",
                              label: t("van.transfer", { ns: "myVehicle" }),
                              onSelect: () => openAction({ kind: "toolTransfer", tool }),
                            },
                            {
                              key: "return",
                              label: t("van.return", { ns: "myVehicle" }),
                              onSelect: () => openAction({ kind: "toolReturn", tool }),
                            },
                          ]),
                      {
                        key: "report",
                        label: t("myTools:reportButton"),
                        danger: true,
                        onSelect: () => openAction({ kind: "toolReport", tool }),
                      },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {action && (
        <div className="modal-overlay" role="presentation" onClick={() => setAction(null)}>
          <form
            className="modal-panel inline-form"
            role="dialog"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleActionSubmit(event)}
          >
            <h2>{t(`van.actionTitle.${action.kind}`, { ns: "myVehicle", name: actionName })}</h2>

            {(action.kind === "materialTransfer" || action.kind === "toolTransfer") && (
              <label>
                {t("stock:materialTransferToLabel")}
                <select value={toUserId} onChange={(event) => setToUserId(event.target.value)} required>
                  <option value="">{t("myTools:transferToPlaceholder")}</option>
                  {coworkers.map((worker) => (
                    <option key={worker.id} value={worker.id}>
                      {worker.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {(action.kind === "materialTransfer" || action.kind === "materialReturn") && (
              <>
                <label>
                  {t("stock:quantityLabel")}
                  <input
                    type="number"
                    min={1}
                    max={actionMax}
                    step={1}
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    required
                  />
                </label>
                <p className="form-hint">{t("stock:available", { count: actionMax ?? 0 })}</p>
              </>
            )}

            {action.kind === "toolReport" && (
              <label>
                {t("myTools:incidentTypeLabel")}
                <select value={incidentType} onChange={(event) => setIncidentType(event.target.value as ToolIncidentType)}>
                  {TOOL_INCIDENT_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {translateStatus(t, "toolIncidents", "incidentType", value)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {action.kind === "toolReport" && (
              <div className="evidence-source">
                <span className="evidence-source__label">
                  {incidentType === "DANIO" ? t("van.photoLabelRequired", { ns: "myVehicle" }) : t("van.photoLabelOptional", { ns: "myVehicle" })}
                </span>
                <div className="evidence-source__buttons">
                  <label className="button-like">
                    <Camera size={18} aria-hidden="true" />
                    {reportPhoto ? t("van.photoRetake", { ns: "myVehicle" }) : t("van.photoTake", { ns: "myVehicle" })}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      hidden
                      onChange={(event) => {
                        setReportPhoto(event.target.files?.[0] ?? null);
                        event.target.value = "";
                      }}
                    />
                  </label>
                </div>
                {reportPhoto && <MediaFilePreview file={reportPhoto} />}
              </div>
            )}

            {action.kind !== "toolTransfer" && action.kind !== "toolReturn" && (
              <label>
                {action.kind === "toolReport" ? t("myTools:descriptionLabel") : t("stock:noteLabel")}
                <input
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={300}
                  required={action.kind === "toolReport"}
                />
              </label>
            )}

            {action.kind !== "toolReport" && (
              <p className="form-hint">
                {action.kind === "materialReturn" || action.kind === "toolReturn"
                  ? t("van.returnHint", { ns: "myVehicle" })
                  : t("van.transferHint", { ns: "myVehicle" })}
              </p>
            )}

            {actionError && (
              <p className="form-error" role="alert">
                {actionError}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" disabled={isSubmitting}>
                {isSubmitting ? t("van.sending", { ns: "myVehicle" }) : t(`van.submit.${action.kind}`, { ns: "myVehicle" })}
              </button>
              <button type="button" onClick={() => setAction(null)}>
                {t("actions.cancel", { ns: "common" })}
              </button>
            </div>
          </form>
        </div>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
