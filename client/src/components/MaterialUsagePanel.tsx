import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Package, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { sendOrQueue } from "../offline/outbox";
import type { MaterialUsage, MaterialUsageSource, MyStock } from "../types/stock";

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
  const [itemId, setItemId] = useState("");
  const [search, setSearch] = useState("");
  const [quantity, setQuantity] = useState("1");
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
  const chosen = options.find((row) => row.itemId === itemId);
  const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const searchTerm = normalize(search.trim());
  const filteredOptions = options
    .filter((row) => row.quantity > 0 && (!searchTerm || normalize(row.item.name).includes(searchTerm)))
    .sort((a, b) => a.item.name.localeCompare(b.item.name));
  const hasAnyStock = Boolean(stock && (stock.personal.length > 0 || stock.vehicles.some((vehicle) => vehicle.stock.length > 0)));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setSavedOffline(false);
    setIsSubmitting(true);
    try {
      const clientEventId = crypto.randomUUID();
      const result = await sendOrQueue({
        id: clientEventId,
        userId: user!.id,
        kind: "usage",
        label: t("offline.label.usage", { ns: "common", name: chosen?.item.name ?? "", quantity }),
        method: "post",
        url: "/stock/usages",
        json: {
          projectId,
          activityId,
          itemId,
          quantity: Number(quantity),
          source: usageSource,
          vehicleId: vehicleId ?? undefined,
          note: note || undefined,
          clientEventId,
        },
      });
      setItemId("");
      setSearch("");
      setQuantity("1");
      setNote("");
      if (result.queued) {
        // Sin conexion: se descuenta en pantalla para no usar dos veces lo mismo.
        setSavedOffline(true);
        setStock((previous) => {
          if (!previous) {
            return previous;
          }
          const take = Number(quantity);
          const dec = (rows: typeof previous.personal) =>
            rows.map((row) => (row.itemId === itemId ? { ...row, quantity: Math.max(0, row.quantity - take) } : row));
          return vehicleId
            ? { ...previous, vehicles: previous.vehicles.map((v) => (v.id === vehicleId ? { ...v, stock: dec(v.stock) } : v)) }
            : { ...previous, personal: dec(previous.personal) };
        });
      } else {
        setSaved(true);
        await load();
      }
    } catch (submitError) {
      setError(translateApiError(t, submitError));
    } finally {
      setIsSubmitting(false);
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
                setItemId("");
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
          <div className="usage-picker">
            <span className="usage-picker__label">{t("usageItem", { ns: "stock" })}</span>
            <div className="usage-picker__search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("usageItemSearch", { ns: "stock" })}
                aria-label={t("usageItemSearch", { ns: "stock" })}
              />
            </div>
            {filteredOptions.length === 0 ? (
              <p className="form-hint">{t("usageItemNoMatch", { ns: "stock" })}</p>
            ) : (
              <ul className="usage-picker__list" role="listbox" aria-label={t("usageItem", { ns: "stock" })}>
                {filteredOptions.map((row) => {
                  const isSelected = row.itemId === itemId;
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={isSelected ? "usage-picker__option usage-picker__option--selected" : "usage-picker__option"}
                        onClick={() => setItemId(isSelected ? "" : row.itemId)}
                      >
                        {row.item.photoUrl ? (
                          <img src={row.item.photoUrl} alt="" className="usage-picker__thumb" loading="lazy" />
                        ) : (
                          <span className="usage-picker__thumb usage-picker__thumb--empty">
                            <Package size={18} aria-hidden="true" />
                          </span>
                        )}
                        <span className="usage-picker__text">
                          <span className="usage-picker__name">{row.item.name}</span>
                          <span className="usage-picker__qty">
                            {row.quantity} {row.item.unit}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <label>
            {t("quantityLabel", { ns: "stock" })}
            <input
              type="number"
              min="1"
              max={chosen?.quantity}
              step="1"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              required
            />
          </label>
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
            <button type="submit" disabled={isSubmitting || !itemId}>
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
