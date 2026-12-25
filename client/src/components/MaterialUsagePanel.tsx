import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { sendOrQueue } from "../offline/outbox";
import { reportLocation } from "../utils/reportLocation";
import type { MaterialUsage, MaterialUsageSource, MyStock } from "../types/stock";
import { MaterialLinesEditor } from "./MaterialLinesEditor";
import { stockRowsAsItems, useMaterialLines } from "./materialLines";

interface MaterialUsagePanelProps {
  projectId: string;
  activityId: string;
  /** Administrador/Gerente cargandolo por este tecnico: usa SU stock. */
  forUserId?: string;
}

/** El trabajador marca el material que uso en esta actividad. Sale de su stock
 * personal o de su Ban; baja de ahi y queda registrado en la carpeta del
 * proyecto (donde la Mercaderista lo puede corregir). */
export function MaterialUsagePanel({ projectId, activityId, forUserId }: MaterialUsagePanelProps) {
  const { t } = useTranslation(["stock", "common"]);
  const { user } = useAuth();

  const [stock, setStock] = useState<MyStock | null>(null);
  const [usages, setUsages] = useState<MaterialUsage[]>([]);
  const [source, setSource] = useState<string>("PERSONAL");
  const materialLines = useMaterialLines();
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [savedOffline, setSavedOffline] = useState(false);

  async function load() {
    try {
      const [stockResponse, usageResponse] = await Promise.all([
        apiClient.get<MyStock>("/stock/mine", { params: forUserId ? { userId: forUserId } : undefined }),
        apiClient.get<{ usages: MaterialUsage[] }>("/stock/usages", { params: { activityId } }),
      ]);
      setStock(stockResponse.data);
      setUsages(usageResponse.data.usages);
    } catch (loadError) {
      setError(translateApiError(t, loadError));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityId, forUserId]);

  // source = "PERSONAL" o el id de una Ban ("VEHICLE:<id>").
  const vehicleId = source.startsWith("VEHICLE:") ? source.slice("VEHICLE:".length) : null;
  const usageSource: MaterialUsageSource = vehicleId ? "VEHICLE" : "PERSONAL";
  const options = vehicleId
    ? (stock?.vehicles.find((vehicle) => vehicle.id === vehicleId)?.stock ?? [])
    : (stock?.personal ?? []);
  const items = stockRowsAsItems(options);
  const hasAnyStock = Boolean(stock && (stock.personal.length > 0 || stock.vehicles.some((vehicle) => vehicle.stock.length > 0)));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setSavedOffline(false);

    const all = materialLines.collect();
    if (all.length === 0) {
      setError(t("addAtLeastOne", { ns: "stock" }));
      return;
    }

    setIsSubmitting(true);
    if (!forUserId) {
      reportLocation(user?.id, "MATERIAL", all.map((line) => `${line.quantity} ${line.name}`).join(", "));
    }
    const done = new Set<string>();
    let anyQueued = false;
    try {
      // Un registro por material (mismo endpoint de siempre; cada uno se guarda
      // sin conexion si hace falta y no se duplica al reintentar).
      for (const line of all) {
        if (!line.itemId) {
          continue;
        }
        const clientEventId = crypto.randomUUID();
        const result = await sendOrQueue({
          id: clientEventId,
          userId: user!.id,
          kind: "usage",
          label: t("offline.label.usage", { ns: "common", name: line.name, quantity: line.quantity }),
          method: "post",
          url: "/stock/usages",
          json: {
            projectId,
            activityId,
            itemId: line.itemId,
            quantity: Number(line.quantity),
            source: usageSource,
            vehicleId: vehicleId ?? undefined,
            note: note || undefined,
            clientEventId,
            forUserId,
          },
        });
        anyQueued = anyQueued || result.queued;
        done.add(line.itemId);
        if (result.queued) {
          // Sin conexion: se descuenta en pantalla para no usar dos veces lo mismo.
          const take = Number(line.quantity);
          setStock((previous) => {
            if (!previous) {
              return previous;
            }
            const dec = (rows: typeof previous.personal) =>
              rows.map((row) => (row.itemId === line.itemId ? { ...row, quantity: Math.max(0, row.quantity - take) } : row));
            return vehicleId
              ? { ...previous, vehicles: previous.vehicles.map((v) => (v.id === vehicleId ? { ...v, stock: dec(v.stock) } : v)) }
              : { ...previous, personal: dec(previous.personal) };
          });
        }
      }
      materialLines.reset();
      setNote("");
      if (anyQueued) {
        setSavedOffline(true);
      } else {
        setSaved(true);
      }
    } catch (submitError) {
      // Lo que ya se registro sale de la lista; queda lo que falta para reintentar.
      materialLines.removeDone(done);
      setError(translateApiError(t, submitError));
    } finally {
      setIsSubmitting(false);
      if (done.size > 0 && !anyQueued) {
        await load();
      }
    }
  }

  return (
    <div className="material-usage-panel">
      {!forUserId && <h4>{t("usageTitleWorker", { ns: "stock" })}</h4>}

      {stock && !hasAnyStock && (
        <p className="form-hint">{t(forUserId ? "usageNoStockFor" : "usageNoStock", { ns: "stock" })}</p>
      )}

      {hasAnyStock && (
        <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
          <label>
            {t("usageSource", { ns: "stock" })}
            <select
              value={source}
              onChange={(event) => {
                setSource(event.target.value);
                materialLines.reset();
              }}
            >
              <option value="PERSONAL">{t(forUserId ? "usageSourcePersonalFor" : "usageSourcePersonal", { ns: "stock" })}</option>
              {stock?.vehicles.map((vehicle) => (
                <option key={vehicle.id} value={`VEHICLE:${vehicle.id}`}>
                  {t("usageSourceVehicle", { ns: "stock", plate: vehicle.plate })}
                </option>
              ))}
            </select>
          </label>

          <MaterialLinesEditor state={materialLines} items={items} placeholder={t("usageItemSearch", { ns: "stock" })} />

          <label>
            {t("usageNote", { ns: "stock" })}
            <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {saved && <p className="card-description">{t("usageSaved", { ns: "stock" })}</p>}
          {savedOffline && <p className="card-description">{t("offline.savedOffline", { ns: "common" })}</p>}
          <div className="form-actions">
            <button type="submit" disabled={isSubmitting || materialLines.isEmpty}>
              {isSubmitting ? t("usageSaving", { ns: "stock" }) : t("usageSubmit", { ns: "stock" })}
            </button>
          </div>
        </form>
      )}

      {usages.length === 0 ? (
        <p className="form-hint">{t("usageNone", { ns: "stock" })}</p>
      ) : (
        <ul className="request-lines">
          {usages.map((usage) => (
            <li key={usage.id}>
              {usage.quantity} {usage.item.unit} — {usage.item.name}
              {usage.note ? ` · ${usage.note}` : ""}
              {usage.recordedBy ? ` · ${t("usageRecordedBy", { ns: "stock", name: usage.recordedBy.name })}` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
