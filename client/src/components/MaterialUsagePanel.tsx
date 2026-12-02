import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { sendOrQueue } from "../offline/outbox";
import { reportLocation } from "../utils/reportLocation";
import type { InventoryItem } from "../types/inventory";
import type { MaterialUsage, MaterialUsageSource, MyStock, StockRow } from "../types/stock";
import { MaterialPicker } from "./MaterialPicker";
import type { MaterialChoice } from "./MaterialPicker";

interface UsageLine extends MaterialChoice {
  key: number;
  quantity: string;
}

let nextKey = 1;

/** El buscador comparte el formato del catalogo: el stock del tecnico se pasa
 * como "items" con su cantidad disponible. */
function stockRowsAsItems(rows: StockRow[]): InventoryItem[] {
  return rows
    .filter((row) => row.quantity > 0)
    .map((row) => ({
      id: row.itemId,
      name: row.item.name,
      type: "MATERIAL",
      unit: row.item.unit,
      stockQuantity: row.quantity,
      lowStockThreshold: null,
      notes: null,
      photoUrl: row.item.photoUrl,
      photoPublicId: null,
      folderId: null,
      createdAt: "",
      updatedAt: "",
    }));
}

interface MaterialUsagePanelProps {
  projectId: string;
  activityId: string;
}

/** El trabajador marca el material que uso en esta actividad. Sale de su stock
 * personal o de su Ban; baja de ahi y queda registrado en la carpeta del
 * proyecto (donde la Mercaderista lo puede corregir). */
export function MaterialUsagePanel({ projectId, activityId }: MaterialUsagePanelProps) {
  const { t } = useTranslation(["stock", "common"]);
  const { user } = useAuth();

  const [stock, setStock] = useState<MyStock | null>(null);
  const [usages, setUsages] = useState<MaterialUsage[]>([]);
  const [source, setSource] = useState<string>("PERSONAL");
  const [lines, setLines] = useState<UsageLine[]>([]);
  const [draft, setDraft] = useState<MaterialChoice | null>(null);
  const [draftQuantity, setDraftQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [savedOffline, setSavedOffline] = useState(false);

  async function load() {
    try {
      const [stockResponse, usageResponse] = await Promise.all([
        apiClient.get<MyStock>("/stock/mine"),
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
  }, [activityId]);

  // source = "PERSONAL" o el id de una Ban ("VEHICLE:<id>").
  const vehicleId = source.startsWith("VEHICLE:") ? source.slice("VEHICLE:".length) : null;
  const usageSource: MaterialUsageSource = vehicleId ? "VEHICLE" : "PERSONAL";
  const options = vehicleId
    ? (stock?.vehicles.find((vehicle) => vehicle.id === vehicleId)?.stock ?? [])
    : (stock?.personal ?? []);
  const items = stockRowsAsItems(options);
  const hasAnyStock = Boolean(stock && (stock.personal.length > 0 || stock.vehicles.some((vehicle) => vehicle.stock.length > 0)));

  function availableOf(itemId: string | null): number | null {
    return options.find((row) => row.itemId === itemId)?.quantity ?? null;
  }

  function addDraft() {
    if (!draft) {
      return;
    }
    setLines((previous) => [...previous, { ...draft, key: nextKey++, quantity: draftQuantity || "1" }]);
    setDraft(null);
    setDraftQuantity("1");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setSavedOffline(false);

    const all: Array<MaterialChoice & { quantity: string; key?: number }> = [...lines];
    if (draft) {
      all.push({ ...draft, quantity: draftQuantity || "1" });
    }
    if (all.length === 0) {
      setError(t("addAtLeastOne", { ns: "stock" }));
      return;
    }

    setIsSubmitting(true);
    reportLocation(user?.id, "MATERIAL", all.map((line) => `${line.quantity} ${line.name}`).join(", "));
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
      setLines([]);
      setDraft(null);
      setDraftQuantity("1");
      setNote("");
      if (anyQueued) {
        setSavedOffline(true);
      } else {
        setSaved(true);
      }
    } catch (submitError) {
      // Lo que ya se registro sale de la lista; queda lo que falta para reintentar.
      setLines((previous) => previous.filter((line) => !line.itemId || !done.has(line.itemId)));
      if (draft?.itemId && done.has(draft.itemId)) {
        setDraft(null);
        setDraftQuantity("1");
      }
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
      <h4>{t("usageTitleWorker", { ns: "stock" })}</h4>

      {stock && !hasAnyStock && <p className="form-hint">{t("usageNoStock", { ns: "stock" })}</p>}

      {hasAnyStock && (
        <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
          <label>
            {t("usageSource", { ns: "stock" })}
            <select
              value={source}
              onChange={(event) => {
                setSource(event.target.value);
                setLines([]);
                setDraft(null);
                setDraftQuantity("1");
              }}
            >
              <option value="PERSONAL">{t("usageSourcePersonal", { ns: "stock" })}</option>
              {stock?.vehicles.map((vehicle) => (
                <option key={vehicle.id} value={`VEHICLE:${vehicle.id}`}>
                  {t("usageSourceVehicle", { ns: "stock", plate: vehicle.plate })}
                </option>
              ))}
            </select>
          </label>

          <ul className="material-rows">
            {lines.map((line) => (
              <li key={line.key} className="material-row">
                <span className="material-row__name">
                  {line.photoUrl ? <img src={line.photoUrl} alt="" className="material-picker__thumb" /> : null}
                  <span>{line.name}</span>
                </span>
                <input
                  type="number"
                  min="1"
                  max={availableOf(line.itemId) ?? undefined}
                  step="1"
                  className="material-row__qty"
                  value={line.quantity}
                  onChange={(event) =>
                    setLines((previous) =>
                      previous.map((other) => (other.key === line.key ? { ...other, quantity: event.target.value } : other)),
                    )
                  }
                  aria-label={t("quantityLabel", { ns: "stock" })}
                  required
                />
                <span className="material-row__unit">{line.unit}</span>
                <button
                  type="button"
                  className="material-row__remove"
                  onClick={() => setLines((previous) => previous.filter((other) => other.key !== line.key))}
                  aria-label={t("removeMaterial", { ns: "stock" })}
                >
                  ✕
                </button>
              </li>
            ))}
            <li className="material-row material-row--draft">
              <MaterialPicker
                items={items.filter((item) => !lines.some((line) => line.itemId === item.id))}
                choice={draft}
                onChoose={setDraft}
                placeholder={t("usageItemSearch", { ns: "stock" })}
                allowFreeText={false}
              />
              <input
                type="number"
                min="1"
                max={availableOf(draft?.itemId ?? null) ?? undefined}
                step="1"
                className="material-row__qty"
                value={draftQuantity}
                onChange={(event) => setDraftQuantity(event.target.value)}
                aria-label={t("quantityLabel", { ns: "stock" })}
                disabled={!draft}
              />
              <span className="material-row__unit">{draft?.unit}</span>
              <button
                type="button"
                className="material-row__add"
                onClick={addDraft}
                disabled={!draft}
                aria-label={t("addMaterial", { ns: "stock" })}
              >
                +
              </button>
            </li>
          </ul>
          {draft && availableOf(draft.itemId) !== null && (
            <p className="form-hint">{t("available", { ns: "stock", count: availableOf(draft.itemId) ?? 0 })}</p>
          )}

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
            <button type="submit" disabled={isSubmitting || (lines.length === 0 && !draft)}>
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
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
