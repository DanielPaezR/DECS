import { useEffect, useState } from "react";
import { MaterialPicker } from "../components/MaterialPicker";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MaterialLinesEditor } from "../components/MaterialLinesEditor";
import { stockRowsAsItems, useMaterialLines } from "../components/materialLines";
import { MediaThumb } from "../components/MediaThumb";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import type { VehicleOutletContext } from "../components/VehicleLayout";
import { useAuth } from "../context/AuthContext";
import type { ToolAssignment, ToolTransferRequest } from "../types/inventory";
import type { MyStock, StockRow, UserMaterialTransfer } from "../types/stock";
import type { MaterialTransfer } from "../types/vehicleMaterial";
import { thumbnailUrl } from "../utils/cloudinaryUrl";

const DEPOSIT = "__deposit__";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Todo lo que tiene el tecnico (a su nombre + en sus Bans), sumado por material:
 * es el mismo recuento que ve en la pestaña Materiales. */
function mergeStock(stock: MyStock): StockRow[] {
  const byItem = new Map<string, StockRow>();
  for (const row of [...stock.personal, ...stock.vehicles.flatMap((vehicle) => vehicle.stock)]) {
    const existing = byItem.get(row.itemId);
    byItem.set(row.itemId, existing ? { ...existing, quantity: existing.quantity + row.quantity } : { ...row, id: row.itemId });
  }
  return [...byItem.values()].filter((row) => row.quantity > 0);
}

interface Recipient {
  id: string;
  name: string;
}

type HistoryEntry = {
  key: string;
  at: string;
  label: string;
  photoUrl: string | null;
  to: string;
  status: "PENDIENTE" | "APROBADA" | "RECHAZADA" | string;
};

/** Pestaña "Enviar": pasar varios materiales (y herramientas) de una vez a otro
 * compañero o devolverlos al Deposito. Usa el mismo inventario y el mismo
 * formulario de lista que el resto de la app; nada se mueve hasta que quien
 * recibe lo acepta. */
export function VehicleSendPage() {
  const { t } = useTranslation(["myVehicle", "stock", "common"]);
  const { vehicle } = useOutletContext<VehicleOutletContext>();
  const { user } = useAuth();

  const [stock, setStock] = useState<MyStock | null>(null);
  const [tools, setTools] = useState<ToolAssignment[]>([]);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [materialTransfers, setMaterialTransfers] = useState<UserMaterialTransfer[]>([]);
  const [toolRequests, setToolRequests] = useState<ToolTransferRequest[]>([]);
  const [legacyTransfers, setLegacyTransfers] = useState<MaterialTransfer[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  const materialLines = useMaterialLines();
  const [selectedTools, setSelectedTools] = useState<Set<string>>(new Set());
  const [destination, setDestination] = useState("");
  const [note, setNote] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  async function load() {
    try {
      const [stockRes, toolsRes, vanToolsRes, transfersRes, toolReqRes] = await Promise.all([
        apiClient.get<MyStock>("/stock/mine"),
        apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments/mine"),
        apiClient
          .get<{ assignments: ToolAssignment[] }>("/tool-assignments/vehicle-mine", { params: { vehicleId: vehicle.id } })
          .catch(() => ({ data: { assignments: [] as ToolAssignment[] } })),
        apiClient.get<{ transfers: UserMaterialTransfer[] }>("/stock/transfers/mine"),
        apiClient
          .get<{ requests: ToolTransferRequest[] }>("/tool-assignments/transfer-requests/mine")
          .catch(() => ({ data: { requests: [] as ToolTransferRequest[] } })),
      ]);
      const seen = new Set<string>();
      setTools(
        [...toolsRes.data.assignments, ...vanToolsRes.data.assignments].filter((tool) =>
          seen.has(tool.id) ? false : (seen.add(tool.id), true),
        ),
      );
      setStock(stockRes.data);
      setMaterialTransfers(transfersRes.data.transfers);
      setToolRequests(toolReqRes.data.requests);
      setLoadError(null);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    }
    // Envios viejos entre Bans que hayan quedado sin resolver.
    apiClient
      .get<{ transfers: MaterialTransfer[] }>("/vehicle-materials/transfers/mine")
      .then((response) => setLegacyTransfers(response.data.transfers))
      .catch(() => setLegacyTransfers([]));
  }

  useEffect(() => {
    void load();
    apiClient
      .get<{ users: Recipient[] }>("/stock/transfers/recipients")
      .then((response) => setRecipients(response.data.users.filter((candidate) => candidate.id !== user?.id)))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id]);

  const items = stock ? stockRowsAsItems(mergeStock(stock)) : [];
  // Herramientas que se pueden mandar: aceptadas y sin otro envio en curso.
  const sendableTools = tools
    .filter((tool) => !tool.pendingAcceptance && !tool.pendingTransferRequest)
    .sort((a, b) => a.item.name.localeCompare(b.item.name));

  function toggleTool(id: string) {
    setSelectedTools((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSendError(null);
    setSentMessage(null);
    const lines = materialLines.collect();
    if (lines.length === 0 && selectedTools.size === 0) {
      setSendError(t("send.needSomething"));
      return;
    }
    if (!destination) {
      setSendError(t("send.destinationPlaceholder"));
      return;
    }
    const toDeposit = destination === DEPOSIT;
    const target = toDeposit ? { toDeposit: true } : { toUserId: destination };
    setIsSending(true);
    const doneItems = new Set<string>();
    const doneTools = new Set<string>();
    try {
      // Un registro por material / herramienta: cada uno se acepta por separado.
      for (const line of lines) {
        if (!line.itemId) {
          continue;
        }
        try {
          await apiClient.post("/stock/transfers", { ...target, itemId: line.itemId, quantity: Number(line.quantity), note: note || undefined });
        } catch (lineError) {
          throw new Error(`${line.name}: ${translateApiError(t, lineError)}`);
        }
        doneItems.add(line.itemId);
      }
      for (const toolId of selectedTools) {
        const tool = tools.find((candidate) => candidate.id === toolId);
        try {
          await apiClient.post(`/tool-assignments/${toolId}/transfer-requests`, target);
        } catch (toolError) {
          throw new Error(`${tool?.item.name ?? ""}: ${translateApiError(t, toolError)}`);
        }
        doneTools.add(toolId);
      }
      materialLines.reset();
      setSelectedTools(new Set());
      setNote("");
      setSentMessage(toDeposit ? t("send.sentToDeposit") : t("send.sentToTechnician"));
    } catch (error) {
      materialLines.removeDone(doneItems);
      setSelectedTools((previous) => new Set([...previous].filter((id) => !doneTools.has(id))));
      setSendError(error instanceof Error ? error.message : translateApiError(t, error));
    } finally {
      setIsSending(false);
      if (doneItems.size > 0 || doneTools.size > 0) {
        await load();
      }
    }
  }

  async function resolveLegacy(transferId: string, approved: boolean) {
    setResolvingId(transferId);
    try {
      await apiClient.patch(`/vehicle-materials/transfers/${transferId}/resolve`, { approved });
      await load();
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setResolvingId(null);
    }
  }

  async function cancelTransfer(transferId: string) {
    setResolvingId(transferId);
    try {
      await apiClient.patch(`/stock/transfers/${transferId}/resolve`, { approved: false });
      await load();
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setResolvingId(null);
    }
  }

  const legacyIncoming = legacyTransfers.filter((transfer) => transfer.status === "PENDIENTE" && transfer.toVehicleId === vehicle.id);

  const history: HistoryEntry[] = [
    ...materialTransfers
      .filter((transfer) => transfer.fromUser.id === user?.id)
      .map((transfer) => ({
        key: `m-${transfer.id}`,
        at: transfer.requestedAt,
        label: `${transfer.quantity} ${transfer.item.unit} — ${transfer.item.name}`,
        photoUrl: transfer.item.photoUrl,
        to: transfer.toUser?.name ?? t("send.toDeposit"),
        status: transfer.status,
      })),
    ...toolRequests
      .filter((request) => request.fromUserId === user?.id || request.fromVehicleId === vehicle.id)
      .map((request) => ({
        key: `t-${request.id}`,
        at: request.requestedAt,
        label: `🔧 ${request.toolAssignment.item.name}`,
        photoUrl: request.toolAssignment.item.photoUrl,
        to: request.toUser?.name ?? request.toVehicle?.plate ?? t("send.toDeposit"),
        status: request.status,
      })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <div className="vehicle-send-page">
      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {legacyIncoming.length > 0 && (
        <section>
          <h2 className="section-label">{t("send.incomingTitle")}</h2>
          <ul className="card-list">
            {legacyIncoming.map((transfer) => (
              <li key={transfer.id} className="card">
                <div className="card-header">
                  <span className="card-title">
                    {transfer.quantity} {transfer.item.unit} — {transfer.item.name}
                  </span>
                </div>
                <span className="card-meta">{t("send.from", { name: transfer.requestedBy.name })}</span>
                <div className="card-actions">
                  <button type="button" onClick={() => void resolveLegacy(transfer.id, true)} disabled={resolvingId === transfer.id}>
                    {t("send.accept")}
                  </button>
                  <button type="button" onClick={() => void resolveLegacy(transfer.id, false)} disabled={resolvingId === transfer.id}>
                    {t("send.reject")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="section-label">{t("send.formTitle")}</h2>
        {stock === null && !loadError ? (
          <p className="page-loading">{t("loading", { ns: "common" })}</p>
        ) : items.length === 0 && sendableTools.length === 0 ? (
          <p className="card-description">{t("send.noStock")}</p>
        ) : (
          <form className="inline-form" onSubmit={(event) => void handleSend(event)}>
            <label>
              {t("send.destinationLabel")}
              <select value={destination} onChange={(event) => setDestination(event.target.value)} required>
                <option value="">{t("send.destinationPlaceholder")}</option>
                {recipients.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </option>
                ))}
                <option value={DEPOSIT}>{t("send.destinationDeposit")}</option>
              </select>
            </label>

            {items.length > 0 && (
              <>
                <span className="form-label">{t("send.materialsLabel")}</span>
                <MaterialLinesEditor state={materialLines} items={items} placeholder={t("send.searchMine")} />
              </>
            )}

            {sendableTools.length > 0 && (
              <div className="send-tools">
                <span className="form-label">{t("send.toolsLabel")}</span>
                {/* Igual que materiales: lupa, y la lista solo sale al tocarla. */}
                <MaterialPicker
                  items={sendableTools
                    .filter((tool) => !selectedTools.has(tool.id))
                    .map((tool) => ({ id: tool.id, name: tool.item.name, unit: "", photoUrl: tool.item.photoUrl }))}
                  choice={null}
                  onChoose={(choice) => choice?.itemId && toggleTool(choice.itemId)}
                  placeholder={t("send.searchTools")}
                  allowFreeText={false}
                  emptyIcon="🔧"
                />
                {selectedTools.size > 0 && (
                  <ul className="send-tools__list">
                    {sendableTools
                      .filter((tool) => selectedTools.has(tool.id))
                      .map((tool) => (
                        <li key={tool.id} className="send-tools__item">
                          {tool.item.photoUrl ? (
                            <img src={thumbnailUrl(tool.item.photoUrl)} alt="" className="material-picker__thumb" loading="lazy" />
                          ) : (
                            <span className="material-picker__thumb material-picker__thumb--empty" aria-hidden="true">
                              🔧
                            </span>
                          )}
                          <span>{tool.item.name}</span>
                          <button
                            type="button"
                            className="material-picker__clear"
                            aria-label={t("send.removeTool")}
                            onClick={() => toggleTool(tool.id)}
                          >
                            ✕
                          </button>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}

            <label>
              {t("send.noteLabel")}
              <input value={note} onChange={(event) => setNote(event.target.value)} placeholder={t("send.notePlaceholder")} maxLength={300} />
            </label>
            {sendError && (
              <p className="form-error" role="alert">
                {sendError}
              </p>
            )}
            {sentMessage && <p className="form-hint">{sentMessage}</p>}
            <div className="form-actions">
              <button type="submit" disabled={isSending || (materialLines.isEmpty && selectedTools.size === 0)}>
                {isSending
                  ? t("send.sending")
                  : t("send.submitCount", { count: materialLines.collectCount() + selectedTools.size })}
              </button>
            </div>
          </form>
        )}
      </section>

      <section>
        <h2 className="section-label">{t("send.outgoingTitle")}</h2>
        {stock && history.length === 0 && <p className="card-description">{t("send.historyEmpty")}</p>}
        <ul className="card-list">
          {history.map((entry) => (
            <li key={entry.key} className="card">
              {entry.photoUrl && (
                <MediaThumb
                  url={entry.photoUrl}
                  alt={entry.label}
                  onClick={() => setLightboxMedia({ url: entry.photoUrl!, alt: entry.label })}
                />
              )}
              <div className="card-header">
                <span className="card-title">{entry.label}</span>
                <span className={entry.status === "PENDIENTE" ? "status-badge status-badge--warning" : "status-badge"}>
                  {t(`send.status.${entry.status}`, { defaultValue: entry.status })}
                </span>
              </div>
              <span className="card-meta">{t("send.to", { name: entry.to })}</span>
              <span className="card-meta">
                {t("send.sentAt")}: {formatDateTime(entry.at)}
              </span>
              {entry.status === "PENDIENTE" && entry.key.startsWith("m-") && (
                <div className="card-actions">
                  <button type="button" onClick={() => void cancelTransfer(entry.key.slice(2))} disabled={resolvingId === entry.key.slice(2)}>
                    {t("send.cancel")}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
