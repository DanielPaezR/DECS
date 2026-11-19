import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MediaThumb } from "../components/MediaThumb";
import { MediaLightbox } from "../components/MediaLightbox";
import { SendVehicleToolsSection } from "../components/SendVehicleToolsSection";
import type { LightboxMedia } from "../components/MediaLightbox";
import type { VehicleOutletContext } from "../components/VehicleLayout";
import type { MaterialTransfer, VehicleMaterialStock, VehicleSummary } from "../types/vehicleMaterial";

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

function destinationLabel(vehicle: VehicleSummary): string {
  return `${vehicle.assignedTo?.name ?? "—"} — ${vehicle.plate}`;
}

/** Pestaña "Enviar": pasar materiales de la Ban a otro tecnico o devolver el
 * sobrante al deposito de la empresa. Nada se mueve hasta que quien recibe lo
 * acepta, y todo queda registrado (quien, cuanto, cuando). */
export function VehicleSendPage() {
  const { t } = useTranslation(["myVehicle", "common"]);
  const { vehicle } = useOutletContext<VehicleOutletContext>();

  const [stocks, setStocks] = useState<VehicleMaterialStock[] | null>(null);
  const [destinations, setDestinations] = useState<VehicleSummary[]>([]);
  const [transfers, setTransfers] = useState<MaterialTransfer[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [destination, setDestination] = useState("");
  const [note, setNote] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  async function load() {
    setLoadError(null);
    try {
      const [stockRes, destinationsRes, transfersRes] = await Promise.all([
        apiClient.get<{ stocks: VehicleMaterialStock[] }>("/vehicle-materials", { params: { vehicleId: vehicle.id } }),
        apiClient.get<{ vehicles: VehicleSummary[] }>("/vehicle-materials/transfers/destinations"),
        apiClient.get<{ transfers: MaterialTransfer[] }>("/vehicle-materials/transfers/mine"),
      ]);
      setStocks(stockRes.data.stocks);
      setDestinations(destinationsRes.data.vehicles);
      setTransfers(transfersRes.data.transfers);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedStock = stocks?.find((stock) => stock.itemId === itemId) ?? null;

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSendError(null);
    setSentMessage(null);
    setIsSending(true);
    try {
      const toDeposit = destination === DEPOSIT;
      await apiClient.post("/vehicle-materials/transfers", {
        fromVehicleId: vehicle.id,
        toVehicleId: toDeposit ? null : destination,
        itemId,
        quantity: Number(quantity),
        note: note || undefined,
      });
      setSentMessage(toDeposit ? t("send.sentToDeposit") : t("send.sentToTechnician"));
      setItemId("");
      setQuantity("1");
      setDestination("");
      setNote("");
      await load();
    } catch (error) {
      setSendError(translateApiError(t, error));
    } finally {
      setIsSending(false);
    }
  }

  async function handleResolve(transferId: string, approved: boolean) {
    setResolveError(null);
    setResolvingId(transferId);
    try {
      await apiClient.patch(`/vehicle-materials/transfers/${transferId}/resolve`, { approved });
      await load();
    } catch (error) {
      setResolveError(translateApiError(t, error));
    } finally {
      setResolvingId(null);
    }
  }

  // "Para mi": la Ban destino es una de las mias (el tecnico logueado la tiene a cargo).
  const myVehicleIds = new Set([vehicle.id]);
  const incoming = (transfers ?? []).filter((transfer) => transfer.toVehicleId && myVehicleIds.has(transfer.toVehicleId));
  const outgoing = (transfers ?? []).filter((transfer) => myVehicleIds.has(transfer.fromVehicleId));

  function transferCard(transfer: MaterialTransfer, direction: "in" | "out") {
    const photoUrl = transfer.item.photoUrl;
    return (
      <li key={transfer.id} className="card">
        {photoUrl && (
          <MediaThumb
            url={photoUrl}
            alt={transfer.item.name}
            onClick={() => setLightboxMedia({ url: photoUrl, alt: transfer.item.name })}
          />
        )}
        <div className="card-header">
          <span className="card-title">
            {transfer.quantity} {transfer.item.unit} — {transfer.item.name}
          </span>
          <span className="status-badge">{t(`send.status.${transfer.status}`)}</span>
        </div>
        <span className="card-meta">
          {direction === "in"
            ? t("send.from", { name: transfer.requestedBy.name })
            : t("send.to", {
                name: transfer.toVehicle ? destinationLabel(transfer.toVehicle) : t("send.toDeposit"),
              })}
        </span>
        <span className="card-meta">
          {t("send.sentAt")}: {formatDateTime(transfer.requestedAt)}
        </span>
        {transfer.note && <p className="card-description">{transfer.note}</p>}
        {transfer.resolutionNote && <p className="card-description">{transfer.resolutionNote}</p>}

        {transfer.status === "PENDIENTE" && direction === "in" && (
          <div className="card-actions">
            <button type="button" onClick={() => void handleResolve(transfer.id, true)} disabled={resolvingId === transfer.id}>
              {t("send.accept")}
            </button>
            <button type="button" onClick={() => void handleResolve(transfer.id, false)} disabled={resolvingId === transfer.id}>
              {t("send.reject")}
            </button>
          </div>
        )}
        {transfer.status === "PENDIENTE" && direction === "out" && (
          <p className="card-description">
            {transfer.toVehicle
              ? t("send.waitingFor", { name: transfer.toVehicle.assignedTo?.name ?? transfer.toVehicle.plate })
              : t("send.waitingForDeposit")}
          </p>
        )}
      </li>
    );
  }

  return (
    <div className="vehicle-send-page">
      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {incoming.some((transfer) => transfer.status === "PENDIENTE") && (
        <section>
          <h2 className="section-label">{t("send.incomingTitle")}</h2>
          {resolveError && (
            <p className="form-error" role="alert">
              {resolveError}
            </p>
          )}
          <ul className="card-list">{incoming.filter((transfer) => transfer.status === "PENDIENTE").map((transfer) => transferCard(transfer, "in"))}</ul>
        </section>
      )}

      <section>
        <h2 className="section-label">{t("send.formTitle")}</h2>
        {stocks && stocks.length === 0 ? (
          <p className="card-description">{t("send.noStock")}</p>
        ) : (
          <form className="inline-form" onSubmit={(event) => void handleSend(event)}>
            <label>
              {t("send.itemLabel")}
              <select value={itemId} onChange={(event) => setItemId(event.target.value)} required>
                <option value="">{t("send.itemPlaceholder")}</option>
                {stocks?.map((stock) => (
                  <option key={stock.itemId} value={stock.itemId}>
                    {stock.item.name} ({t("send.available", { count: stock.quantity })} {stock.item.unit})
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("send.quantityLabel")}
              <input
                type="number"
                min={1}
                max={selectedStock?.quantity}
                step={1}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                required
              />
            </label>
            <label>
              {t("send.destinationLabel")}
              <select value={destination} onChange={(event) => setDestination(event.target.value)} required>
                <option value="">{t("send.destinationPlaceholder")}</option>
                {destinations.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {destinationLabel(candidate)}
                  </option>
                ))}
                <option value={DEPOSIT}>{t("send.destinationDeposit")}</option>
              </select>
            </label>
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
              <button type="submit" disabled={isSending || stocks === null}>
                {t("send.submit")}
              </button>
            </div>
          </form>
        )}
      </section>

      <SendVehicleToolsSection vehicleId={vehicle.id} destinations={destinations} />

      <section>
        <h2 className="section-label">{t("send.outgoingTitle")}</h2>
        {transfers && outgoing.length === 0 && incoming.length === 0 && <p className="card-description">{t("send.historyEmpty")}</p>}
        <ul className="card-list">
          {outgoing.map((transfer) => transferCard(transfer, "out"))}
          {incoming.filter((transfer) => transfer.status !== "PENDIENTE").map((transfer) => transferCard(transfer, "in"))}
        </ul>
      </section>

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
