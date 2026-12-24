import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { FilterBar } from "../components/FilterBar";
import { HistoryFilters } from "../components/HistoryFilters";
import { PageHeader } from "../components/PageHeader";
import { EMPTY_HISTORY_FILTER, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";
import { downloadStockExport } from "../utils/reportExport";
import type { ReportExportFormat } from "../utils/reportExport";

const MOVEMENT_TYPES = [
  "ENTREGA",
  "PASE",
  "DEVOLUCION",
  "BAN",
  "HERRAMIENTA",
  "COMPRA",
  "GASOLINA",
] as const;
type MovementType = (typeof MOVEMENT_TYPES)[number];
const MOVEMENT_STATUSES = [
  "PENDIENTE",
  "ACEPTADA",
  "RECHAZADA",
  "DEVUELTA",
] as const;
type MovementStatus = (typeof MOVEMENT_STATUSES)[number];

interface Movement {
  id: string;
  type: MovementType;
  sentAt: string;
  day: string;
  item: { id: string; name: string; unit: string };
  quantity: number;
  from: string;
  to: string;
  userIds: string[];
  sentBy: string | null;
  project: string | null;
  status: MovementStatus;
  resolvedAt: string | null;
  resolvedBy: string | null;
  note: string | null;
  /** Foto de la factura (compras y gasolina). */
  invoicePhotoUrl?: string | null;
}

/** El proveedor de una compra va completo (no es una persona). */
function fromLabel(movement: Movement): string {
  return movement.type === "COMPRA" || movement.type === "GASOLINA" ? movement.from : shortName(movement.from);
}

interface Person {
  id: string;
  name: string;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    timeZone: "America/Aruba",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "Jaime Rafael Chimbo Andagana" -> "Jaime Rafael"; "Depósito" y "Ban ..." quedan igual. */
function shortName(name: string): string {
  return name.startsWith("Ban ") ? name : name.split(" ").slice(0, 2).join(" ");
}

const STATUS_CLASS: Record<MovementStatus, string> = {
  PENDIENTE: "status-badge status-badge--warning",
  ACEPTADA: "status-badge status-badge--success",
  RECHAZADA: "status-badge status-badge--danger",
  DEVUELTA: "status-badge status-badge--muted",
};

/** Rango (from/to) del filtro del calendario, para la descarga. */
function filterRange(filter: HistoryFilterValue): {
  from?: string;
  to?: string;
} {
  if (filter.day) {
    return { from: filter.day, to: filter.day };
  }
  if (filter.month) {
    const [year, month] = filter.month.split("-").map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    return {
      from: `${filter.month}-01`,
      to: `${filter.month}-${String(lastDay).padStart(2, "0")}`,
    };
  }
  return {};
}

/**
 * Historial de movimientos del inventario: cada entrega del Deposito, pase
 * entre tecnicos, devolucion al Deposito y herramienta — de donde a donde,
 * si lo aceptaron, quien y a que hora. Descargable en Excel/PDF.
 */
export function InventoryMovementsPage() {
  const { t } = useTranslation(["stock", "common"]);
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] =
    useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);
  const [type, setType] = useState<MovementType | "">("");
  const [status, setStatus] = useState<MovementStatus | "">("");
  const [userId, setUserId] = useState("");
  const [busyFormat, setBusyFormat] = useState<ReportExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    apiClient
      .get<{ movements: Movement[] }>("/stock/movements")
      .then((response) => setMovements(response.data.movements))
      .catch((error: unknown) => setLoadError(translateApiError(t, error)));
    apiClient
      .get<{ technicians: Person[] }>("/stock/views/technicians")
      .then((response) =>
        setPeople(
          response.data.technicians.map(({ id, name }) => ({ id, name })),
        ),
      )
      .catch(() => setPeople([]));
  }, [t]);

  const scoped = useMemo(
    () =>
      (movements ?? []).filter(
        (movement) =>
          (!type || movement.type === type) &&
          (!status || movement.status === status) &&
          (!userId || movement.userIds.includes(userId)),
      ),
    [movements, type, status, userId],
  );

  const visible = useMemo(
    () =>
      scoped.filter((movement) =>
        matchesHistory(filter, movement.day, [
          movement.item.name,
          movement.from,
          movement.to,
          movement.sentBy,
          movement.project,
          movement.note,
        ]),
      ),
    [scoped, filter],
  );

  const pendingCount = visible.filter(
    (movement) => movement.status === "PENDIENTE",
  ).length;

  function clearFilters() {
    setType("");
    setStatus("");
    setUserId("");
    setFilter(EMPTY_HISTORY_FILTER);
  }

  async function handleDownload(format: ReportExportFormat) {
    setExportError(null);
    setBusyFormat(format);
    const message = await downloadStockExport(t, {
      scope: "movements",
      ...filterRange(filter),
      type: type || undefined,
      status: status || undefined,
      userId: userId || undefined,
      q: filter.search.trim() || undefined,
      format,
    });
    setExportError(message);
    setBusyFormat(null);
  }

  return (
    <div className="inventory-movements-page">
      <PageHeader
        title={t("movements.title")}
        back={{ to: "/inventory", label: t("backToFolders") }}
      >
        <div className="stock-report-buttons stock-report-buttons--compact">
          <button
            type="button"
            disabled={busyFormat !== null || !movements}
            onClick={() => void handleDownload("xlsx")}
          >
            {busyFormat === "xlsx" ? t("downloading") : t("reportExcel")}
          </button>
          <button
            type="button"
            disabled={busyFormat !== null || !movements}
            onClick={() => void handleDownload("pdf")}
          >
            {busyFormat === "pdf" ? t("downloading") : t("reportPdf")}
          </button>
        </div>
      </PageHeader>

      <p className="page-intro">{t("movements.intro")}</p>
      {exportError && (
        <p className="form-error" role="alert">
          {exportError}
        </p>
      )}

      <FilterBar onClear={clearFilters}>
        <label>
          {t("movements.typeLabel")}
          <select
            value={type}
            onChange={(event) =>
              setType(event.target.value as MovementType | "")
            }
          >
            <option value="">{t("movements.allTypes")}</option>
            {MOVEMENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {t(`movements.type.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("movements.statusLabel")}
          <select
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as MovementStatus | "")
            }
          >
            <option value="">{t("movements.allStatuses")}</option>
            {MOVEMENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`movements.status.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("movements.personLabel")}
          <select
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
          >
            <option value="">{t("movements.allPeople")}</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
      </FilterBar>

      <HistoryFilters
        value={filter}
        onChange={setFilter}
        placeholder={t("movements.searchPlaceholder")}
        dates={scoped.map((movement) => movement.day)}
      />

      {!movements && !loadError && (
        <p className="page-loading">{t("loading", { ns: "common" })}</p>
      )}
      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {movements && (
        <section>
          <h2 className="section-label">
            {t("movements.count", { count: visible.length })}
            {pendingCount > 0 &&
              ` · ${t("movements.pendingCount", { count: pendingCount })}`}
          </h2>
          {visible.length === 0 ? (
            <p>
              {movements.length === 0
                ? t("movements.empty")
                : t("movements.noResults")}
            </p>
          ) : (
            <>
              <ul className="card-list movements-cards">
                {visible.map((movement) => (
                  <li key={movement.id} className="card">
                    <div className="card-header">
                      <span className="card-title">
                        {movement.item.name} · {movement.quantity}{" "}
                        {movement.item.unit}
                      </span>
                      <span className={STATUS_CLASS[movement.status]}>
                        {t(`movements.status.${movement.status}`)}
                      </span>
                    </div>
                    <span className="movements-route">
                      {fromLabel(movement)} → {shortName(movement.to)}
                    </span>
                    <span className="card-meta">
                      {t(`movements.type.${movement.type}`)} ·{" "}
                      {t("movements.columns.sentAt")}{" "}
                      {formatDateTime(movement.sentAt)}
                    </span>
                    {movement.project && (
                      <span className="card-meta">
                        {t("movements.forProject", {
                          project: movement.project,
                        })}
                      </span>
                    )}
                    {movement.resolvedAt && (
                      <span className="card-meta">
                        {t(`movements.status.${movement.status}`)}{" "}
                        {formatDateTime(movement.resolvedAt)}
                        {movement.resolvedBy
                          ? ` · ${shortName(movement.resolvedBy)}`
                          : ""}
                      </span>
                    )}
                    {movement.note && (
                      <p className="card-description">{movement.note}</p>
                    )}
                    {movement.invoicePhotoUrl && (
                      <a href={movement.invoicePhotoUrl} target="_blank" rel="noreferrer">
                        {t("purchase.viewInvoice")}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              <div className="report-table-wrapper movements-table-wrapper">
                <table className="report-table movements-table">
                  <thead>
                    <tr>
                      <th>{t("movements.columns.sentAt")}</th>
                      <th>{t("movements.columns.type")}</th>
                      <th>{t("movements.columns.item")}</th>
                      <th>{t("movements.columns.quantity")}</th>
                      <th>{t("movements.columns.from")}</th>
                      <th>{t("movements.columns.to")}</th>
                      <th>{t("movements.columns.status")}</th>
                      <th>{t("movements.columns.resolvedAt")}</th>
                      <th>{t("movements.columns.note")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((movement) => (
                      <tr key={movement.id}>
                        <td>{formatDateTime(movement.sentAt)}</td>
                        <td>{t(`movements.type.${movement.type}`)}</td>
                        <td className="work-log-wrap">{movement.item.name}</td>
                        <td>
                          {movement.quantity} {movement.item.unit}
                        </td>
                        <td className="work-log-wrap">
                          {fromLabel(movement)}
                          {movement.sentBy &&
                            movement.sentBy !== movement.from && (
                              <span className="work-log-description">
                                {t("movements.sentBy", {
                                  name: shortName(movement.sentBy),
                                })}
                              </span>
                            )}
                        </td>
                        <td className="work-log-wrap">
                          {shortName(movement.to)}
                          {movement.project && (
                            <span className="work-log-description">
                              {t("movements.forProject", {
                                project: movement.project,
                              })}
                            </span>
                          )}
                        </td>
                        <td>
                          <span className={STATUS_CLASS[movement.status]}>
                            {t(`movements.status.${movement.status}`)}
                          </span>
                        </td>
                        <td>
                          {movement.resolvedAt
                            ? formatDateTime(movement.resolvedAt)
                            : "—"}
                          {movement.resolvedBy && (
                            <span className="work-log-description">
                              {shortName(movement.resolvedBy)}
                            </span>
                          )}
                        </td>
                        <td className="work-log-wrap">
                          {movement.note ?? ""}
                          {movement.invoicePhotoUrl && (
                            <a className="work-log-description" href={movement.invoicePhotoUrl} target="_blank" rel="noreferrer">
                              {t("purchase.viewInvoice")}
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
