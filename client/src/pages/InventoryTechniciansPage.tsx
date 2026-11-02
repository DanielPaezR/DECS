import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CreateTechnicianForm } from "../components/CreateTechnicianForm";
import { DeliverMaterialPanel } from "../components/DeliverMaterialPanel";
import { IconPicker } from "../components/IconPicker";
import { InventorySearchBar } from "../components/InventorySearchBar";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { StockReportButtons } from "../components/StockReportButtons";
import { useAuth } from "../context/AuthContext";
import { isTopManagerRole } from "../types/auth";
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

/** Sin mayusculas ni acentos: "bateria" encuentra "Batería". */
function normalizeText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

type TechnicianFilter = "ALL" | "TOOLS" | "MATERIALS";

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
  const navigate = useNavigate();
  const { user, permissions } = useAuth();
  // Crear / editar / dar de baja tecnicos es gestionar usuarios: solo
  // Administrador y Gerente (y solo si tienen la seccion de usuarios activa).
  const canManageUsers = Boolean(user && isTopManagerRole(user.role) && (permissions === null || permissions.USUARIOS));

  const [technicians, setTechnicians] = useState<TechnicianSummary[] | null>(null);
  const [detail, setDetail] = useState<TechnicianDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDeliverOpen, setIsDeliverOpen] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxMedia | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<TechnicianFilter>("ALL");
  const [isIconOpen, setIsIconOpen] = useState(false);
  const [iconEmoji, setIconEmoji] = useState("");
  const [iconPhoto, setIconPhoto] = useState<File | null>(null);
  const [isSavingIcon, setIsSavingIcon] = useState(false);
  const [iconError, setIconError] = useState<string | null>(null);
  const [isDeactivateOpen, setIsDeactivateOpen] = useState(false);
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  function openIconPanel() {
    setIconEmoji(detail?.user.inventoryEmoji ?? "");
    setIconPhoto(null);
    setIconError(null);
    setIsIconOpen((open) => !open);
  }

  async function handleSaveIcon() {
    setIconError(null);
    setIsSavingIcon(true);
    try {
      // El emoji va en el perfil del usuario; la foto es SU foto de perfil.
      await apiClient.patch(`/auth/users/${userId}`, { inventoryEmoji: iconEmoji });
      if (iconPhoto) {
        const formData = new FormData();
        formData.append("photo", iconPhoto);
        await apiClient.patch(`/auth/users/${userId}/photo`, formData);
      }
      setIsIconOpen(false);
      await load();
    } catch (saveError) {
      setIconError(translateApiError(t, saveError));
    } finally {
      setIsSavingIcon(false);
    }
  }

  async function handleDeactivate() {
    setDeactivateError(null);
    setIsDeactivating(true);
    try {
      await apiClient.patch(`/auth/users/${userId}/deactivate`);
      setIsDeactivateOpen(false);
      navigate("/inventory/technicians");
    } catch (deactivateFailure) {
      setDeactivateError(translateApiError(t, deactivateFailure));
    } finally {
      setIsDeactivating(false);
    }
  }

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
    setIsCreateOpen(false);
    setIsIconOpen(false);
    setQuery("");
    setFilter("ALL");
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  if (!userId) {
    return (
      <div className="inventory-page">
        <PageHeader
          title={t("techniciansTitle", { ns: "stock" })}
          back={{ to: "/inventory", label: t("backToFolders", { ns: "stock" }) }}
        >
          {canManageUsers && (
            <button type="button" onClick={() => setIsCreateOpen((open) => !open)}>
              {t("newTechnician", { ns: "stock" })}
            </button>
          )}
        </PageHeader>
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
        {canManageUsers && isCreateOpen && (
          <CreateTechnicianForm onCreated={() => void load()} onClose={() => setIsCreateOpen(false)} />
        )}
        {technicians && technicians.length === 0 && <p>{t("noTechnicians", { ns: "stock" })}</p>}
        {technicians && (
          <ul className="folder-grid">
            {technicians.map((technician) => (
              <li key={technician.id} className="folder-card">
                <Link to={`/inventory/technicians/${technician.id}`} className="folder-card__open">
                  <span className="folder-card__icon" aria-hidden="true">
                    {technician.photoUrl ? (
                      <img src={technician.photoUrl} alt="" className="folder-card__photo" />
                    ) : (
                      technician.inventoryEmoji || "👷"
                    )}
                  </span>
                  <span className="folder-card__name">{technician.name}</span>
                  {!technician.isActive && <span className="status-badge status-badge--muted">{t("inactiveBadge", { ns: "stock" })}</span>}
                  <span className="folder-card__count">{t("toolCount", { ns: "stock", count: technician.toolCount })}</span>
                  <span className="folder-card__count">
                    {t("materialCount", { ns: "stock", count: technician.materialCount })}
                  </span>
                  {technician.vanMaterialCount > 0 && (
                    <span className="folder-card__count">{t("vanCount", { ns: "stock", count: technician.vanMaterialCount })}</span>
                  )}
                </Link>
                {canManageUsers && (
                  <div className="folder-card__actions">
                    <Link to={`/users/${technician.id}`} className="button-link">
                      {t("editTechnician", { ns: "stock" })}
                    </Link>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="inventory-page">
      <PageHeader
        title={detail?.user.name ?? t("techniciansTitle", { ns: "stock" })}
        back={{ to: "/inventory/technicians", label: t("techniciansTitle", { ns: "stock" }) }}
      >
        {detail?.user.isActive !== false && (
          <button type="button" onClick={() => setIsDeliverOpen((open) => !open)}>
            {t("deliverButton", { ns: "stock" })}
          </button>
        )}
        {canManageUsers && (
          <button type="button" onClick={openIconPanel}>
            {t("changeIcon", { ns: "stock" })}
          </button>
        )}
        {canManageUsers && (
          <Link to={`/users/${userId}`} className="button-link">
            {t("editTechnician", { ns: "stock" })}
          </Link>
        )}
        {canManageUsers && detail?.user.isActive && (
          <button type="button" className="danger-button" onClick={() => setIsDeactivateOpen(true)}>
            {t("deactivateTechnician", { ns: "stock" })}
          </button>
        )}
      </PageHeader>
      {detail && !detail.user.isActive && (
        <p className="form-hint">
          <span className="status-badge status-badge--muted">{t("inactiveBadge", { ns: "stock" })}</span>{" "}
          {t("inactiveHint", { ns: "stock" })}
        </p>
      )}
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

      {canManageUsers && isIconOpen && detail && (
        <div className="inline-form">
          <h2>{t("changeIconTitle", { ns: "stock" })}</h2>
          <IconPicker
            emoji={iconEmoji}
            onEmojiChange={setIconEmoji}
            defaultIcon="👷"
            photoFile={iconPhoto}
            onPhotoFileChange={setIconPhoto}
            existingPhotoUrl={detail.user.photoUrl}
          />
          <p className="form-hint">{t("technicianPhotoHint", { ns: "stock" })}</p>
          {iconError && (
            <p className="form-error" role="alert">
              {iconError}
            </p>
          )}
          <div className="form-actions">
            <button type="button" onClick={() => void handleSaveIcon()} disabled={isSavingIcon}>
              {t("saveIcon", { ns: "stock" })}
            </button>
            <button type="button" onClick={() => setIsIconOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </div>
      )}

      {isDeliverOpen && (
        <DeliverMaterialPanel presetUserId={userId} onDone={() => void load()} onCancel={() => setIsDeliverOpen(false)} />
      )}

      {detail && (
        <>
          <InventorySearchBar
            value={query}
            onChange={setQuery}
            placeholder={t("searchTechnicianPlaceholder", { ns: "stock" })}
            filterValue={filter}
            onFilterChange={(value) => setFilter(value as TechnicianFilter)}
            filterLabel={t("filterLabel", { ns: "stock" })}
            filterOptions={[
              { value: "ALL", label: t("filterAll", { ns: "stock" }) },
              { value: "TOOLS", label: t("filterTools", { ns: "stock" }) },
              { value: "MATERIALS", label: t("filterMaterials", { ns: "stock" }) },
            ]}
          />

          {(() => {
            const needle = normalizeText(query.trim());
            const matches = (name: string) => !needle || normalizeText(name).includes(needle);
            const showTools = filter !== "MATERIALS";
            const showMaterials = filter !== "TOOLS";
            const tools = detail.tools.filter((tool) => matches(tool.item.name));
            const materials = detail.materials.filter((row) => matches(row.item.name));
            const isSearching = Boolean(needle) || filter !== "ALL";
            const empty = <p className="form-hint">{isSearching ? t("noResults", { ns: "stock" }) : t("nothingYet", { ns: "stock" })}</p>;

            return (
              <>
                {showTools && (
                  <section>
                    <h2 className="section-label">{t("toolsTitle", { ns: "stock" })}</h2>
                    {tools.length === 0 ? (
                      empty
                    ) : (
                      <ul className="inventory-grid">
                        {tools.map((tool) => (
                          <ItemTile key={tool.id} item={tool.item} onZoom={setLightbox} />
                        ))}
                      </ul>
                    )}
                  </section>
                )}

                {showMaterials && (
                  <section>
                    <h2 className="section-label">{t("materialsTitle", { ns: "stock" })}</h2>
                    {materials.length === 0 ? empty : <MaterialGrid rows={materials} onZoom={setLightbox} />}
                  </section>
                )}

                <section>
                  <h2 className="section-label">{t("vanTitle", { ns: "stock" })}</h2>
                  {detail.vehicles.length === 0 && <p className="form-hint">{t("vanEmpty", { ns: "stock" })}</p>}
                  {detail.vehicles.map((vehicle) => {
                    const vanMaterials = vehicle.materials.filter((row) => matches(row.item.name));
                    const vanTools = vehicle.tools.filter((tool) => matches(tool.item.name));
                    return (
                      <div key={vehicle.id} className="stock-van">
                        <h3>
                          {vehicle.plate} — {vehicle.brand} {vehicle.model}
                        </h3>
                        {showMaterials &&
                          (vanMaterials.length === 0 ? (
                            <p className="form-hint">{isSearching ? t("noResults", { ns: "stock" }) : t("vanEmpty", { ns: "stock" })}</p>
                          ) : (
                            <MaterialGrid rows={vanMaterials} onZoom={setLightbox} />
                          ))}
                        {showTools && vanTools.length > 0 && (
                          <>
                            <h4>{t("vanTools", { ns: "stock" })}</h4>
                            <ul className="inventory-grid">
                              {vanTools.map((tool) => (
                                <ItemTile key={tool.id} item={tool.item} onZoom={setLightbox} />
                              ))}
                            </ul>
                          </>
                        )}
                      </div>
                    );
                  })}
                </section>

                {filter !== "TOOLS" && (
                  <section>
                    <h2 className="section-label">{t("deliveriesTitle", { ns: "stock" })}</h2>
                    {(() => {
                      const rows = detail.deliveries.filter((delivery) => matches(delivery.item.name));
                      return rows.length === 0 ? (
                        empty
                      ) : (
                        <ul className="request-lines">
                          {rows.map((delivery) => (
                            <li key={delivery.id}>
                              {formatDate(delivery.createdAt)} — {delivery.quantity} {delivery.item.unit} {delivery.item.name} ·{" "}
                              {t("deliveredBy", { ns: "stock", name: delivery.deliveredBy.name })}
                            </li>
                          ))}
                        </ul>
                      );
                    })()}
                  </section>
                )}

                {filter !== "TOOLS" && (
                  <section>
                    <h2 className="section-label">{t("usagesTitle", { ns: "stock" })}</h2>
                    {(() => {
                      const rows = detail.usages.filter((usage) => matches(usage.item.name));
                      return rows.length === 0 ? (
                        empty
                      ) : (
                        <ul className="request-lines">
                          {rows.map((usage) => (
                            <li key={usage.id}>
                              {formatDate(usage.createdAt)} — {usage.quantity} {usage.item.unit} {usage.item.name} · {usage.project?.name}
                            </li>
                          ))}
                        </ul>
                      );
                    })()}
                  </section>
                )}
              </>
            );
          })()}
        </>
      )}

      {isDeactivateOpen && detail && (
        <ConfirmDialog
          title={t("deactivateTitle", { ns: "stock" })}
          message={
            t("deactivateMessage", { ns: "stock", name: detail.user.name }) +
            // La advertencia de lo pendiente solo sale si de verdad tiene algo.
            (detail.tools.length + detail.materials.length > 0
              ? ` ${t("deactivateHoldings", { ns: "stock", tools: detail.tools.length, materials: detail.materials.length })}`
              : "")
          }
          confirmLabel={t("deactivateTechnician", { ns: "stock" })}
          isConfirming={isDeactivating}
          error={deactivateError}
          onConfirm={() => void handleDeactivate()}
          onCancel={() => {
            setIsDeactivateOpen(false);
            setDeactivateError(null);
          }}
        />
      )}

      <MediaLightbox media={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
