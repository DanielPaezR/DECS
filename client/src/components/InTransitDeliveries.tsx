import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { Delivery } from "../types/stock";
import { ConfirmDialog } from "./ConfirmDialog";
import { PendingGroup } from "./PendingGroup";
import { shortName } from "../utils/shortName";

interface InTransitDeliveriesProps {
  /** Cambia cuando se hace un envio nuevo, para volver a leer la lista. */
  refreshKey?: number;
  /** Al cancelar un envio el material vuelve al Deposito: quien lo usa recarga. */
  onChanged?: () => void;
}

interface Batch {
  batchId: string;
  toUser: { id: string; name: string };
  createdAt: string;
  lines: Delivery[];
}

/**
 * "En camino": material que salio del Deposito hacia un tecnico que todavia
 * no lo acepto. Ya no cuenta en el Deposito y aun no esta en su Ban; sin esta
 * lista parecia que el material habia desaparecido. Quien maneja inventario
 * puede cancelar el envio y el material vuelve al Deposito.
 */
export function InTransitDeliveries({ refreshKey = 0, onChanged }: InTransitDeliveriesProps) {
  const { t } = useTranslation(["stock", "common"]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toCancel, setToCancel] = useState<Batch | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  async function load() {
    try {
      const response = await apiClient.get<{ deliveries: Delivery[] }>("/stock/deliveries/pending");
      setDeliveries(response.data.deliveries);
    } catch {
      // No bloquea la pagina del Deposito si esta lista no carga.
    }
  }

  useEffect(() => {
    void load();
  }, [refreshKey]);

  const batches = useMemo(() => {
    const byBatch = new Map<string, Batch>();
    for (const delivery of deliveries) {
      const batch = byBatch.get(delivery.batchId) ?? {
        batchId: delivery.batchId,
        toUser: delivery.toUser,
        createdAt: delivery.createdAt,
        lines: [],
      };
      batch.lines.push(delivery);
      byBatch.set(delivery.batchId, batch);
    }
    return [...byBatch.values()];
  }, [deliveries]);

  async function confirmCancel() {
    if (!toCancel) {
      return;
    }
    setIsCancelling(true);
    setError(null);
    try {
      await apiClient.patch(`/stock/deliveries/batches/${toCancel.batchId}/cancel`);
      setToCancel(null);
      await load();
      onChanged?.();
    } catch (cancelError) {
      setError(translateApiError(t, cancelError));
    } finally {
      setIsCancelling(false);
    }
  }

  if (batches.length === 0) {
    return null;
  }

  const byTechnician = new Map<string, Batch[]>();
  for (const batch of batches) {
    byTechnician.set(batch.toUser.name, [...(byTechnician.get(batch.toUser.name) ?? []), batch]);
  }
  const lineCount = deliveries.length;

  return (
    <details className="pending-block in-transit">
      <summary className="pending-block__summary">
        {t("inTransit.title", { ns: "stock" })}
        <span className="unread-badge unread-badge--inline">{lineCount}</span>
      </summary>
      <p className="card-description">{t("inTransit.hint", { ns: "stock" })}</p>
      {[...byTechnician.entries()].map(([name, technicianBatches]) => (
        <PendingGroup
          key={name}
          title={t("inTransit.groupTitle", { ns: "stock", name: shortName(name) })}
          count={technicianBatches.reduce((sum, batch) => sum + batch.lines.length, 0)}
        >
          <ul className="card-list">
            {technicianBatches.map((batch) => (
              <li key={batch.batchId} className="card">
                <span className="card-meta">
                  {new Date(batch.createdAt).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <ul className="in-transit__lines">
                  {batch.lines.map((line) => (
                    <li key={line.id}>
                      {line.quantity} {line.item.unit} — {line.item.name}
                    </li>
                  ))}
                </ul>
                <div className="card-actions">
                  <button type="button" className="danger-button" onClick={() => setToCancel(batch)}>
                    {t("inTransit.cancel", { ns: "stock" })}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </PendingGroup>
      ))}

      {toCancel && (
        <ConfirmDialog
          title={t("inTransit.cancelTitle", { ns: "stock" })}
          message={t("inTransit.cancelMessage", { ns: "stock", name: toCancel.toUser.name })}
          confirmLabel={t("inTransit.cancel", { ns: "stock" })}
          isConfirming={isCancelling}
          error={error}
          onConfirm={() => void confirmCancel()}
          onCancel={() => {
            setToCancel(null);
            setError(null);
          }}
        />
      )}
    </details>
  );
}
