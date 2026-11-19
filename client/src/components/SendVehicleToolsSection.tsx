import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { ToolAssignment } from "../types/inventory";
import type { VehicleSummary } from "../types/vehicleMaterial";

const DEPOSIT = "__deposit__";

interface SendVehicleToolsSectionProps {
  vehicleId: string;
  /** Bans de otros tecnicos (mismas opciones que el envio de materiales). */
  destinations: VehicleSummary[];
}

/** Pestaña "Enviar" de la Ban, parte de herramientas: mandar una herramienta
 * de la Ban a la Ban de otro tecnico o devolverla al Deposito. Igual que los
 * materiales: no se mueve hasta que quien recibe la acepta. */
export function SendVehicleToolsSection({ vehicleId, destinations }: SendVehicleToolsSectionProps) {
  const { t } = useTranslation(["myVehicle", "common"]);
  const [tools, setTools] = useState<ToolAssignment[] | null>(null);
  const [assignmentId, setAssignmentId] = useState("");
  const [destination, setDestination] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  async function load() {
    try {
      const response = await apiClient.get<{ assignments: ToolAssignment[] }>("/tool-assignments/vehicle-mine", {
        params: { vehicleId },
      });
      setTools(response.data.assignments);
    } catch (loadError) {
      setError(translateApiError(t, loadError));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleId]);

  const available = (tools ?? []).filter((tool) => !tool.pendingTransferRequest);
  const pending = (tools ?? []).filter((tool) => tool.pendingTransferRequest);

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSentMessage(null);
    setIsSending(true);
    try {
      const toDeposit = destination === DEPOSIT;
      await apiClient.post(`/tool-assignments/${assignmentId}/transfer-requests`, toDeposit ? { toDeposit: true } : { toVehicleId: destination });
      setSentMessage(toDeposit ? t("sendTools.sentToDeposit") : t("sendTools.sentToTechnician"));
      setAssignmentId("");
      setDestination("");
      await load();
    } catch (sendError) {
      setError(translateApiError(t, sendError));
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section>
      <h2 className="section-label">{t("sendTools.formTitle")}</h2>
      {tools && tools.length === 0 ? (
        <p className="card-description">{t("sendTools.noTools")}</p>
      ) : (
        <form className="inline-form" onSubmit={(event) => void handleSend(event)}>
          <label>
            {t("sendTools.toolLabel")}
            <select value={assignmentId} onChange={(event) => setAssignmentId(event.target.value)} required>
              <option value="">{t("sendTools.toolPlaceholder")}</option>
              {available.map((tool) => (
                <option key={tool.id} value={tool.id}>
                  {tool.item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("send.destinationLabel")}
            <select value={destination} onChange={(event) => setDestination(event.target.value)} required>
              <option value="">{t("send.destinationPlaceholder")}</option>
              {destinations.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {`${candidate.assignedTo?.name ?? "—"} — ${candidate.plate}`}
                </option>
              ))}
              <option value={DEPOSIT}>{t("sendTools.destinationDeposit")}</option>
            </select>
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {sentMessage && <p className="form-hint">{sentMessage}</p>}
          <div className="form-actions">
            <button type="submit" disabled={isSending || tools === null}>
              {t("send.submit")}
            </button>
          </div>
        </form>
      )}

      {pending.length > 0 && (
        <ul className="card-list">
          {pending.map((tool) => {
            const target = tool.pendingTransferRequest!;
            const name = target.toUser?.name ?? (target.toVehicle ? target.toVehicle.plate : t("sendTools.depositName"));
            return (
              <li key={tool.id} className="card">
                <div className="card-header">
                  <span className="card-title">{tool.item.name}</span>
                  <span className="status-badge">{t("send.status.PENDIENTE")}</span>
                </div>
                <span className="card-meta">{t("sendTools.pendingFor", { name })}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
