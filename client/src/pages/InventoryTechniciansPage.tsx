import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CreateTechnicianForm } from "../components/CreateTechnicianForm";
import { DeliverMaterialPanel } from "../components/DeliverMaterialPanel";
import { DeliverToolPanel } from "../components/DeliverToolPanel";
import { IconPicker } from "../components/IconPicker";
import { InventorySearchBar } from "../components/InventorySearchBar";
import { KebabMenu } from "../components/KebabMenu";
import { ToolIncidentReportDialog } from "../components/ToolIncidentReportDialog";
import type { KebabMenuItem } from "../components/KebabMenu";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { StockReportButtons } from "../components/StockReportButtons";
import { useAuth } from "../context/AuthContext";
import { isTopManagerRole } from "../types/auth";
import type { StockItem, StockRow, TechnicianDetail, TechnicianSummary } from "../types/stock";
import { shortPersonName } from "../utils/personName";
import { avatarUrl } from "../utils/cloudinaryUrl";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function ItemTile({
  item,
  quantity,
  onZoom,
  menuLabel,
  menuItems,
  badge,
}: {
  item: StockItem;
  quantity?: number;
  /** Ej. "Falta que la acepte" (herramienta enviada y todavia sin aceptar). */
  badge?: string;
  onZoom: (media: LightboxMedia) => void;
  menuLabel?: string;
  menuItems?: KebabMenuItem[];
}) {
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
      {badge && <span className="status-badge status-badge--warning">{badge}</span>}
      {quantity !== undefined && (
        <div className="inventory-tile__facts">
          <span>
            {quantity} {item.unit}
          </span>
        </div>
      )}
      {menuItems && menuItems.length > 0 && <KebabMenu className="inventory-tile__menu" label={menuLabel ?? item.name} items={menuItems} />}
    </li>
  );
}

/** Sin mayusculas ni acentos: "bateria" encuentra "Batería". */
function normalizeText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

type TechnicianFilter = "ALL" | "TOOLS" | "MATERIALS";

/** Lo que se esta corrigiendo en un item a nombre del tecnico (pide confirmacion). */
type PendingAction =
  | { kind: "adjust"; row: StockRow }
  | { kind: "returnMaterial"; row: StockRow }
  | { kind: "removeMaterial"; row: StockRow }
  | { kind: "returnTool"; tool: TechnicianDetail["tools"][number] };

function MaterialGrid({
  rows,
  onZoom,
  menuFor,
}: {
  rows: StockRow[];
  onZoom: (media: LightboxMedia) => void;
  menuFor?: (row: StockRow) => { label: string; items: KebabMenuItem[] };
}) {
  return (
    <ul className="inventory-grid">
      {rows.map((row) => {
        const menu = menuFor?.(row);
        return <ItemTile key={row.id} item={row.item} quantity={row.quantity} onZoom={onZoom} menuLabel={menu?.label} menuItems={menu?.items} />;
      })}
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
  const [isDeliverToolOpen, setIsDeliverToolOpen] = useState(false);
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
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [reportTool, setReportTool] = useState<{ id: string; name: string } | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [adjustQuantity, setAdjustQuantity] = useState("");
  const [adjustReturn, setAdjustReturn] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  function startPending(action: PendingAction) {
    setApplyError(null);
    setAdjustQuantity(action.kind === "adjust" ? String(action.row.quantity) : "");
    setAdjustReturn(false);
    setPending(action);
  }

  async function handleApply() {
    if (!pending) {
      return;
    }
    setApplyError(null);
    const materialUrl = (row: StockRow) => `/stock/technicians/${userId}/materials/${row.itemId}`;
    try {
      setIsApplying(true);
      if (pending.kind === "adjust") {
        const quantity = Number(adjustQuantity);
        if (adjustQuantity.trim() === "" || !Number.isInteger(quantity) || quantity < 0) {
          setApplyError(t("adjustInvalid", { ns: "stock" }));
          return;
        }
        await apiClient.patch(materialUrl(pending.row), { quantity, returnToDeposit: adjustReturn });
      } else if (pending.kind === "returnMaterial") {
        await apiClient.patch(materialUrl(pending.row), { quantity: 0, returnToDeposit: true });
      } else if (pending.kind === "removeMaterial") {
        await apiClient.patch(materialUrl(pending.row), { quantity: 0 });
      } else {
        await apiClient.patch(`/tool-assignments/${pending.tool.id}/return`);
      }
      setPending(null);
      await load();
    } catch (applyFailure) {
      setApplyError(translateApiError(t, applyFailure));
    } finally {
      setIsApplying(false);
    }
  }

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
    setIsDeliverToolOpen(false);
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
                      <img src={avatarUrl(technician.photoUrl)} alt="" className="folder-card__photo" loading="lazy" />
                    ) : (
                      technician.inventoryEmoji || "👷"
                    )}
                  </span>
                  <span className="folder-card__name" title={technician.name}>{shortPersonName(technician.name)}</span>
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
          <>
            <button
              type="button"
              onClick={() => {
                setIsDeliverToolOpen(false);
                setIsDeliverOpen((open) => !open);
              }}
            >
              {t("deliverButton", { ns: "stock" })}
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                setIsDeliverOpen(false);
                setIsDeliverToolOpen((open) => !open);
              }}
            >
              {t("deliverToolButton", { ns: "stock" })}
            </button>
          </>
        )}
        {canManageUsers && (
          <button type="button" className="button-secondary" onClick={openIconPanel}>
            {t("changeIcon", { ns: "stock" })}
          </button>
        )}
        {canManageUsers && (
          <Link to={`/users/${userId}`} className="button-link button-secondary">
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
      {reportNotice && <p className="card-description" role="status">{reportNotice}</p>}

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
      {isDeliverToolOpen && (
        <DeliverToolPanel presetUserId={userId} onDone={() => void load()} onCancel={() => setIsDeliverToolOpen(false)} />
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
                          <ItemTile
                            key={tool.id}
                            item={tool.item}
                            badge={tool.pendingAcceptance ? t("deliveryStatus.PENDIENTE", { ns: "stock" }) : undefined}
                            onZoom={setLightbox}
                            menuLabel={t("itemMenuLabel", { ns: "stock", name: tool.item.name })}
                            menuItems={[
                              { key: "history", label: t("historyOption", { ns: "stock" }), to: `/inventory/${tool.item.id}/history` },
                              {
                                key: "report",
                                label: t("reportToolOption", { ns: "stock" }),
                                onSelect: () => {
                                  setReportNotice(null);
                                  setReportTool({ id: tool.id, name: tool.item.name });
                                },
                              },
                              { key: "return", label: t("returnToolOption", { ns: "stock" }), danger: true, onSelect: () => startPending({ kind: "returnTool", tool }) },
                            ]}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                )}

                {showMaterials && (
                  <section>
                    <h2 className="section-label">{t("materialsTitle", { ns: "stock" })}</h2>
                    {materials.length === 0 ? empty : (
                      <MaterialGrid
                        rows={materials}
                        onZoom={setLightbox}
                        menuFor={(row) => ({
                          label: t("itemMenuLabel", { ns: "stock", name: row.item.name }),
                          items: [
                            { key: "edit", label: t("editQuantity", { ns: "stock" }), onSelect: () => startPending({ kind: "adjust", row }) },
                            { key: "return", label: t("returnMaterialOption", { ns: "stock" }), onSelect: () => startPending({ kind: "returnMaterial", row }) },
                            { key: "remove", label: t("removeMaterialOption", { ns: "stock" }), danger: true, onSelect: () => startPending({ kind: "removeMaterial", row }) },
                          ],
                        })}
                      />
                    )}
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
                              {formatDate(delivery.createdAt)} — {delivery.quantity} {delivery.item.unit} {delivery.item.name}
                              {delivery.project ? ` ${t("deliveredForProject", { ns: "stock", project: delivery.project.name })}` : ""} ·{" "}
                              {t("deliveredBy", { ns: "stock", name: delivery.deliveredBy.name })}
                              {delivery.status && delivery.status !== "APROBADA" && (
                                <>
                                  {" "}
                                  <span
                                    className={
                                      delivery.status === "PENDIENTE" ? "status-badge status-badge--warning" : "status-badge status-badge--muted"
                                    }
                                  >
                                    {t(`deliveryStatus.${delivery.status}`, { ns: "stock" })}
                                  </span>
                                </>
                              )}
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

      {pending && detail && (() => {
        const techName = detail.user.name;
        const row = pending.kind === "returnTool" ? null : pending.row;
        const itemName = pending.kind === "returnTool" ? pending.tool.item.name : pending.row.item.name;
        const copy = {
          adjust: { title: "adjustTitle", message: "adjustHint", confirm: "adjustSave" },
          returnMaterial: { title: "returnMaterialTitle", message: "returnMaterialMessage", confirm: "returnMaterialConfirm" },
          removeMaterial: { title: "removeMaterialTitle", message: "removeMaterialMessage", confirm: "removeMaterialConfirm" },
          returnTool: { title: "returnToolTitle", message: "returnToolMessage", confirm: "returnToolConfirm" },
        }[pending.kind];
        const params = { ns: "stock", name: itemName, tech: techName, quantity: row?.quantity, unit: row?.item.unit };
        return (
          <ConfirmDialog
            title={t(copy.title, params)}
            message={t(copy.message, params)}
            confirmLabel={t(copy.confirm, { ns: "stock" })}
            isConfirming={isApplying}
            error={applyError}
            onConfirm={() => void handleApply()}
            onCancel={() => setPending(null)}
          >
            {pending.kind === "adjust" && row && (
              <>
                <label>
                  {t("adjustQuantityLabel", { ns: "stock", unit: row.item.unit })}
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={adjustQuantity}
                    onChange={(event) => setAdjustQuantity(event.target.value)}
                    autoFocus
                  />
                </label>
                <label className="feature-toggle">
                  <input type="checkbox" checked={adjustReturn} onChange={(event) => setAdjustReturn(event.target.checked)} />
                  {t("adjustReturnLabel", { ns: "stock" })}
                </label>
              </>
            )}
          </ConfirmDialog>
        );
      })()}

      {reportTool && detail && (
        <ToolIncidentReportDialog
          tool={{ ...reportTool, holder: detail.user.name }}
          onCancel={() => setReportTool(null)}
          onDone={() => {
            setReportTool(null);
            setReportNotice(t("reportToolSent", { ns: "stock" }));
          }}
        />
      )}

      <MediaLightbox media={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
