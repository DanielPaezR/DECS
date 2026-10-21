import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { DeliverMaterialPanel } from "../components/DeliverMaterialPanel";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { StockReportButtons } from "../components/StockReportButtons";
import type { StockItem, StockRow, TechnicianDetail, TechnicianSummary } from "../types/stock";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function ItemTile({ item, quantity, onZoom }: { item: StockItem; quantity?: number; onZoom: (media: LightboxMedia) => void }) {
  return (
    <li className="inventory-tile">
      {item.photoUrl ? (
        <MediaThumb url={item.photoUrl} alt={item.name} onClick={() => onZoom({ url: item.photoUrl as string, alt: item.name })} />
      ) : (
        <div className="inventory-tile__placeholder" aria-hidden="true">
          {item.type === "HERRAMIENTA" ? "🛠️" : "📦"}
        </div>
      )}
      <span className="inventory-tile__name">{item.name}</span>
      {quantity !== undefined && (
        <div className="inventory-tile__facts">
          <span>
            {quantity} {item.unit}
          </span>
        </div>
      )}
    </li>
  );
}

function MaterialGrid({ rows, onZoom }: { rows: StockRow[]; onZoom: (media: LightboxMedia) => void }) {
  return (
    <ul className="inventory-grid">
      {rows.map((row) => (
        <ItemTile key={row.id} item={row.item} quantity={row.quantity} onZoom={onZoom} />
      ))}
    </ul>
  );
}

/** Carpeta "Tecnicos": cada tecnico con lo que tiene a cargo (herramientas,
 * materiales a su nombre, y por separado lo de su Ban). */
export function InventoryTechniciansPage() {
  const { t } = useTranslation(["stock", "common"]);
  const { userId } = useParams<{ userId: string }>();

  const [technicians, setTechnicians] = useState<TechnicianSummary[] | null>(null);
  const [detail, setDetail] = useState<TechnicianDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDeliverOpen, setIsDeliverOpen] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxMedia | null>(null);

  async function load() {
    setError(null);
    try {
      if (userId) {
        const response = await apiClient.get<TechnicianDetail>(`/stock/views/technicians/${userId}`);
        setDetail(response.data);
      } else {
        const response = await apiClient.get<{ technicians: TechnicianSummary[] }>("/stock/views/technicians");
        setTechnicians(response.data.technicians);
      }
    } catch (loadError) {
      setError(translateApiError(t, loadError));
    }
  }

  useEffect(() => {
    setDetail(null);
    setIsDeliverOpen(false);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  if (!userId) {
    return (
      <div className="inventory-page">
        <PageHeader title={t("techniciansTitle", { ns: "stock" })} />
        <nav className="inventory-breadcrumb">
          <Link to="/inventory">{t("backToFolders", { ns: "stock" })}</Link>
          <span aria-hidden="true"> › </span>
          <span>{t("techniciansTitle", { ns: "stock" })}</span>
        </nav>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <StockReportButtons scope="deliveries" label={t("deliveriesReport", { ns: "stock" })} />
        {technicians && technicians.length === 0 && <p>{t("noTechnicians", { ns: "stock" })}</p>}
        {technicians && (
          <ul className="folder-grid">
            {technicians.map((technician) => (
              <li key={technician.id} className="folder-card">
                <Link to={`/inventory/technicians/${technician.id}`} className="folder-card__open">
                  <span className="folder-card__icon" aria-hidden="true">
                    👷
                  </span>
                  <span className="folder-card__name">{technician.name}</span>
                  <span className="folder-card__count">{t("toolCount", { ns: "stock", count: technician.toolCount })}</span>
                  <span className="folder-card__count">
                    {t("materialCount", { ns: "stock", count: technician.materialCount })}
                  </span>
                  {technician.vanMaterialCount > 0 && (
                    <span className="folder-card__count">{t("vanCount", { ns: "stock", count: technician.vanMaterialCount })}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="inventory-page">
      <PageHeader title={detail?.user.name ?? t("techniciansTitle", { ns: "stock" })}>
        <button type="button" onClick={() => setIsDeliverOpen((open) => !open)}>
          {t("deliverButton", { ns: "stock" })}
        </button>
      </PageHeader>
      <nav className="inventory-breadcrumb">
        <Link to="/inventory">{t("backToFolders", { ns: "stock" })}</Link>
        <span aria-hidden="true"> › </span>
        <Link to="/inventory/technicians">{t("backToTechnicians", { ns: "stock" })}</Link>
        <span aria-hidden="true"> › </span>
        <span>{detail?.user.name}</span>
      </nav>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <StockReportButtons scope="technician" id={userId} />

      {isDeliverOpen && (
        <DeliverMaterialPanel presetUserId={userId} onDone={() => void load()} onCancel={() => setIsDeliverOpen(false)} />
      )}

      {detail && (
        <>
          <section>
            <h2 className="section-label">{t("toolsTitle", { ns: "stock" })}</h2>
            {detail.tools.length === 0 ? (
              <p className="form-hint">{t("nothingYet", { ns: "stock" })}</p>
            ) : (
              <ul className="inventory-grid">
                {detail.tools.map((tool) => (
                  <ItemTile key={tool.id} item={tool.item} onZoom={setLightbox} />
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="section-label">{t("materialsTitle", { ns: "stock" })}</h2>
            {detail.materials.length === 0 ? (
              <p className="form-hint">{t("nothingYet", { ns: "stock" })}</p>
            ) : (
              <MaterialGrid rows={detail.materials} onZoom={setLightbox} />
            )}
          </section>

          <section>
            <h2 className="section-label">{t("vanTitle", { ns: "stock" })}</h2>
            {detail.vehicles.length === 0 && <p className="form-hint">{t("vanEmpty", { ns: "stock" })}</p>}
            {detail.vehicles.map((vehicle) => (
              <div key={vehicle.id} className="stock-van">
                <h3>
                  {vehicle.plate} — {vehicle.brand} {vehicle.model}
                </h3>
                {vehicle.materials.length === 0 ? (
                  <p className="form-hint">{t("vanEmpty", { ns: "stock" })}</p>
                ) : (
                  <MaterialGrid rows={vehicle.materials} onZoom={setLightbox} />
                )}
                {vehicle.tools.length > 0 && (
                  <>
                    <h4>{t("vanTools", { ns: "stock" })}</h4>
                    <ul className="inventory-grid">
                      {vehicle.tools.map((tool) => (
                        <ItemTile key={tool.id} item={tool.item} onZoom={setLightbox} />
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ))}
          </section>

          <section>
            <h2 className="section-label">{t("deliveriesTitle", { ns: "stock" })}</h2>
            {detail.deliveries.length === 0 ? (
              <p className="form-hint">{t("nothingYet", { ns: "stock" })}</p>
            ) : (
              <ul className="request-lines">
                {detail.deliveries.map((delivery) => (
                  <li key={delivery.id}>
                    {formatDate(delivery.createdAt)} — {delivery.quantity} {delivery.item.unit} {delivery.item.name} ·{" "}
                    {t("deliveredBy", { ns: "stock", name: delivery.deliveredBy.name })}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="section-label">{t("usagesTitle", { ns: "stock" })}</h2>
            {detail.usages.length === 0 ? (
              <p className="form-hint">{t("nothingYet", { ns: "stock" })}</p>
            ) : (
              <ul className="request-lines">
                {detail.usages.map((usage) => (
                  <li key={usage.id}>
                    {formatDate(usage.createdAt)} — {usage.quantity} {usage.item.unit} {usage.item.name} · {usage.project?.name}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <MediaLightbox media={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
