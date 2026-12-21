import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { requestAlertsRefresh } from "../types/alerts";
import type { ToolTransferRequest } from "../types/inventory";
import type { UserMaterialTransfer } from "../types/stock";
import type { MaterialTransfer } from "../types/vehicleMaterial";
import { PendingGroup } from "./PendingGroup";
import { shortName } from "../utils/shortName";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Una devolucion pendiente, sea material (de su nombre o de la Ban) o herramienta. */
interface PendingReturn {
  key: string;
  kind: "technician" | "vehicle" | "tool";
  id: string;
  personName: string;
  label: string;
  detail?: string;
  note?: string | null;
  sentAt: string;
}

interface DepositReturnsSectionProps {
  /** Al aceptar algo entra al Deposito: quien lo usa recarga sus items. */
  onChanged?: () => void;
}

/**
 * Inventario > Depósito: lo que los tecnicos devuelven al Deposito y la
 * Mercaderista tiene que aceptar (material de su nombre, de su Ban, o
 * herramientas). Plegable y agrupado por tecnico, para que no tape los
 * items del Deposito. Aceptar suma al Deposito; rechazar lo deja con el tecnico.
 */
export function DepositReturnsSection({ onChanged }: DepositReturnsSectionProps) {
  const { t } = useTranslation(["materialRequests", "stock", "common"]);
  const [vehicleReturns, setVehicleReturns] = useState<MaterialTransfer[]>([]);
  const [toolReturns, setToolReturns] = useState<ToolTransferRequest[]>([]);
  const [technicianReturns, setTechnicianReturns] = useState<UserMaterialTransfer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  async function load() {
    const [technician, tools, vehicle] = await Promise.allSettled([
      apiClient.get<{ transfers: UserMaterialTransfer[] }>("/stock/transfers/deposit"),
      apiClient.get<{ requests: ToolTransferRequest[] }>("/tool-assignments/transfer-requests/deposit"),
      apiClient.get<{ transfers: MaterialTransfer[] }>("/vehicle-materials/transfers", { params: { status: "PENDIENTE" } }),
    ]);
    if (technician.status === "fulfilled") {
      setTechnicianReturns(technician.value.data.transfers);
    }
    if (tools.status === "fulfilled") {
      setToolReturns(tools.value.data.requests);
    }
    if (vehicle.status === "fulfilled") {
      setVehicleReturns(vehicle.value.data.transfers.filter((transfer) => transfer.toVehicleId === null));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const groups = useMemo(() => {
    const all: PendingReturn[] = [
      ...technicianReturns.map((transfer) => ({
        key: `t-${transfer.id}`,
        kind: "technician" as const,
        id: transfer.id,
        personName: transfer.fromUser.name,
        label: `${transfer.quantity} ${transfer.item.unit} — ${transfer.item.name}`,
        note: transfer.note,
        sentAt: transfer.requestedAt,
      })),
      ...vehicleReturns.map((transfer) => ({
        key: `v-${transfer.id}`,
        kind: "vehicle" as const,
        id: transfer.id,
        personName: transfer.requestedBy.name,
        label: `${transfer.quantity} ${transfer.item.unit} — ${transfer.item.name}`,
        detail: transfer.fromVehicle.plate,
        note: transfer.note,
        sentAt: transfer.requestedAt,
      })),
      ...toolReturns.map((request) => ({
        key: `h-${request.id}`,
        kind: "tool" as const,
        id: request.id,
        personName: request.fromUser?.name ?? request.fromVehicle?.plate ?? "—",
        label: `🔧 ${request.toolAssignment.item.name}`,
        sentAt: request.requestedAt,
      })),
    ];
    const byPerson = new Map<string, PendingReturn[]>();
    for (const item of all) {
      byPerson.set(item.personName, [...(byPerson.get(item.personName) ?? []), item]);
    }
    return [...byPerson.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [technicianReturns, vehicleReturns, toolReturns]);

  const total = groups.reduce((sum, [, items]) => sum + items.length, 0);

  async function resolve(item: PendingReturn, approved: boolean) {
    setError(null);
    setResolvingKey(item.key);
    const url =
      item.kind === "technician"
        ? `/stock/transfers/${item.id}/resolve`
        : item.kind === "vehicle"
          ? `/vehicle-materials/transfers/${item.id}/resolve`
          : `/tool-assignments/transfer-requests/${item.id}/resolve`;
    try {
      await apiClient.patch(url, { approved });
      await load();
      requestAlertsRefresh();
      if (approved) {
        onChanged?.();
      }
    } catch (resolveError) {
      setError(translateApiError(t, resolveError));
    } finally {
      setResolvingKey(null);
    }
  }

  if (total === 0) {
    return null;
  }

  return (
    <details className="pending-block" open>
      <summary className="pending-block__summary">
        {t("depositReturns.title", { ns: "materialRequests" })}
        <span className="unread-badge unread-badge--inline">{total}</span>
      </summary>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {groups.map(([personName, items]) => (
        <PendingGroup
          key={personName}
          title={t("depositReturns.groupTitle", { ns: "materialRequests", name: shortName(personName) })}
          count={items.length}
        >
          <ul className="card-list">
            {items.map((item) => (
              <li key={item.key} className="card">
                <span className="card-title">{item.label}</span>
                <span className="card-meta">
                  {item.detail ? `${item.detail} · ` : ""}
                  {formatDateTime(item.sentAt)}
                </span>
                {item.note && <p className="card-description">{item.note}</p>}
                <div className="card-actions">
                  <button type="button" onClick={() => void resolve(item, true)} disabled={resolvingKey === item.key}>
                    {t("depositReturns.accept", { ns: "materialRequests" })}
                  </button>
                  <button type="button" onClick={() => void resolve(item, false)} disabled={resolvingKey === item.key}>
                    {t("depositReturns.reject", { ns: "materialRequests" })}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </PendingGroup>
      ))}
    </details>
  );
}
