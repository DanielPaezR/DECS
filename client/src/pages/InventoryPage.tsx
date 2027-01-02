import axios from "axios";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeftRight, ClipboardList, Folder, HardHat, Warehouse } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { BulkItemsForm } from "../components/BulkItemsForm";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { IconPicker } from "../components/IconPicker";
import { InventorySearchBar } from "../components/InventorySearchBar";
import { KebabMenu } from "../components/KebabMenu";
import { MediaFilePreview } from "../components/MediaFilePreview";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { DeliverMaterialPanel } from "../components/DeliverMaterialPanel";
import { InTransitDeliveries } from "../components/InTransitDeliveries";
import { DepositReturnsSection } from "../components/DepositReturnsSection";
import { AddPurchasePanel } from "../components/AddPurchasePanel";
import { useNavAlertCounts } from "../context/NavAlertsContext";
import { DeliverToolPanel } from "../components/DeliverToolPanel";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { StockReportButtons } from "../components/StockReportButtons";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { canManageInventory, isTopManagerRole } from "../types/auth";
import { INVENTORY_ITEM_TYPES } from "../types/inventory";
import type { InventoryFolder, InventoryItem, InventoryItemType } from "../types/inventory";
import { formatCurrency } from "../utils/formatCurrency";
import { thumbnailUrl } from "../utils/cloudinaryUrl";
import { PhotoInput } from "../components/PhotoInput";

interface ItemFormState {
  name: string;
  type: InventoryItemType;
  unit: string;
  stockQuantity: string;
  lowStockThreshold: string;
  notes: string;
  price: string;
  folderId: string;
}

const EMPTY_FORM: ItemFormState = {
  name: "",
  type: "MATERIAL",
  unit: "",
  stockQuantity: "0",
  lowStockThreshold: "",
  notes: "",
  price: "",
  folderId: "",
};

function itemToFormState(item: InventoryItem): ItemFormState {
  return {
    name: item.name,
    type: item.type,
    unit: item.unit,
    stockQuantity: String(item.stockQuantity),
    lowStockThreshold: item.lowStockThreshold === null ? "" : String(item.lowStockThreshold),
    notes: item.notes ?? "",
    price: item.price == null ? "" : String(item.price),
    folderId: item.folderId ?? "",
  };
}

function isLowStock(item: InventoryItem): boolean {
  return item.lowStockThreshold !== null && item.stockQuantity <= item.lowStockThreshold;
}

/** Inventario estilo Sortly: primero las carpetas, y al abrir una, la cuadricula
 * de sus items (foto, descripcion, precio y cantidad). La Mercaderista (y
 * Admin/Gerente) crea, renombra y elimina carpetas y mueve items entre ellas. */
const DEPOSIT_ALIAS = "deposit";

// Errores de "lo tiene un tecnico / esta en un proyecto / tiene historial".
const IN_USE_CODES = [
  "INVENTORY_ITEM_HAS_HISTORY",
  "INVENTORY_ITEM_HAS_ACTIVE_ASSIGNMENTS",
  "INVENTORY_ITEM_HAS_PENDING_REQUESTS",
];

export function InventoryPage() {
  const { t } = useTranslation(["inventory", "stock", "common"]);
  const { user, permissions } = useAuth();
  // Solo Administrador/Gerente borran un item "de todo lado".
  const canDeleteEverywhere = Boolean(user && isTopManagerRole(user.role));
  const canManage = Boolean(user && canManageInventory(user.role, permissions));
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedFolderId = searchParams.get("folder");

  const [folders, setFolders] = useState<InventoryFolder[] | null>(null);
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<InventoryItemType | "">("");
  const [search, setSearch] = useState("");

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [form, setForm] = useState<ItemFormState>(EMPTY_FORM);
  const [photo, setPhoto] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [itemToDelete, setItemToDelete] = useState<InventoryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteEverywhere, setDeleteEverywhere] = useState(false);

  // Carpetas: formulario de crear/renombrar y confirmacion de borrado.
  const [isFolderFormOpen, setIsFolderFormOpen] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [folderName, setFolderName] = useState("");
  const [folderEmoji, setFolderEmoji] = useState("");
  const [folderPhoto, setFolderPhoto] = useState<File | null>(null);
  const [folderPhotoRemoved, setFolderPhotoRemoved] = useState(false);
  const [editingFolderPhotoUrl, setEditingFolderPhotoUrl] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<InventoryFolder | null>(null);
  const [isDeletingFolder, setIsDeletingFolder] = useState(false);
  const [deleteFolderError, setDeleteFolderError] = useState<string | null>(null);

  // Mover items: seleccion multiple dentro de la carpeta abierta.
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  // Los cuadritos de seleccionar solo aparecen en "modo seleccion": se entra
  // desde el menu de tres puntitos de un item o dejandolo presionado.
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const longPressTimer = useRef<number | null>(null);
  const longPressStart = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClick = useRef(false);
  const [moveTargetId, setMoveTargetId] = useState("");
  const [moveError, setMoveError] = useState<string | null>(null);

  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);
  const [isDeliverOpen, setIsDeliverOpen] = useState(false);
  const [inTransitKey, setInTransitKey] = useState(0);
  const [isDeliverToolOpen, setIsDeliverToolOpen] = useState(false);
  const [isPurchaseOpen, setIsPurchaseOpen] = useState(false);
  const alertCounts = useNavAlertCounts();

  const selectedFolder = folders?.find((folder) => folder.id === selectedFolderId) ?? null;

  async function loadFolders() {
    try {
      const response = await apiClient.get<{ folders: InventoryFolder[] }>("/inventory/folders");
      setFolders(response.data.folders);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    }
  }

  async function loadItems() {
    if (!selectedFolderId || selectedFolderId === DEPOSIT_ALIAS) {
      setItems(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ items: InventoryItem[] }>("/inventory", {
        params: { folderId: selectedFolderId, ...(typeFilter ? { type: typeFilter } : {}) },
      });
      setItems(response.data.items);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadFolders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Los avisos de devoluciones llevan a /inventory?folder=deposit: se abre el Depósito.
  useEffect(() => {
    const deposit = folders?.find((folder) => folder.isDeposit);
    if (selectedFolderId === DEPOSIT_ALIAS && deposit) {
      setSearchParams({ folder: deposit.id }, { replace: true });
    }
  }, [folders, selectedFolderId, setSearchParams]);

  useEffect(() => {
    setSelectedItemIds(new Set());
    setIsSelectionMode(false);
    setMoveTargetId("");
    setSearch("");
    setIsDeliverOpen(false);
    setIsDeliverToolOpen(false);
    void loadItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter, selectedFolderId]);

  function openFolder(folderId: string | null) {
    setIsFormOpen(false);
    setSearchParams(folderId ? { folder: folderId } : {});
  }

  function openFolderForm(folder?: InventoryFolder) {
    setEditingFolderId(folder?.id ?? null);
    setFolderName(folder?.name ?? "");
    setFolderEmoji(folder?.emoji ?? "");
    setFolderPhoto(null);
    setFolderPhotoRemoved(false);
    setEditingFolderPhotoUrl(folder?.photoUrl ?? null);
    setFolderError(null);
    setIsFolderFormOpen(true);
  }

  async function handleFolderSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFolderError(null);
    try {
      // multipart: la foto es opcional.
      const formData = new FormData();
      formData.append("name", folderName);
      formData.append("emoji", folderEmoji);
      if (folderPhoto) {
        formData.append("photo", folderPhoto);
      } else if (folderPhotoRemoved) {
        formData.append("removePhoto", "true");
      }
      if (editingFolderId) {
        await apiClient.patch(`/inventory/folders/${editingFolderId}`, formData);
      } else {
        await apiClient.post("/inventory/folders", formData);
      }
      setIsFolderFormOpen(false);
      await loadFolders();
    } catch (error) {
      setFolderError(translateApiError(t, error));
    }
  }

  async function handleDeleteFolder() {
    if (!folderToDelete) {
      return;
    }
    setDeleteFolderError(null);
    setIsDeletingFolder(true);
    try {
      // Con items: se vacia sin borrar nada (ver deleteFolder en el servidor).
      await apiClient.delete(`/inventory/folders/${folderToDelete.id}`, {
        params: folderToDelete.itemCount > 0 ? { emptyIt: true } : undefined,
      });
      setFolderToDelete(null);
      if (selectedFolderId === folderToDelete.id) {
        openFolder(null);
      }
      await loadFolders();
    } catch (error) {
      setDeleteFolderError(translateApiError(t, error));
    } finally {
      setIsDeletingFolder(false);
    }
  }

  function openCreateForm() {
    setIsBulkOpen(false);
    setIsPurchaseOpen(false);
    setEditingItemId(null);
    setForm({ ...EMPTY_FORM, folderId: selectedFolderId ?? "" });
    setPhoto(null);
    setFormError(null);
    setIsFormOpen(true);
  }

  function openEditForm(item: InventoryItem) {
    setEditingItemId(item.id);
    setForm(itemToFormState(item));
    setPhoto(null);
    setFormError(null);
    setIsFormOpen(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setIsSubmitting(true);
    try {
      // FormData (no JSON): la foto es opcional pero el backend ya espera
      // multipart siempre para este endpoint (ver inventory.routes.ts,
      // imageUpload.single("photo")) -- mismo criterio que vehicles
      // incidentes, un solo camino sirve con o sin archivo adjunto.
      const formData = new FormData();
      formData.append("name", form.name);
      formData.append("type", form.type);
      formData.append("unit", form.unit);
      formData.append("stockQuantity", form.stockQuantity);
      formData.append("lowStockThreshold", form.lowStockThreshold);
      formData.append("price", form.price);
      if (form.folderId) {
        formData.append("folderId", form.folderId);
      }
      if (form.notes) {
        formData.append("notes", form.notes);
      }
      if (photo) {
        formData.append("photo", photo);
      }
      if (editingItemId) {
        await apiClient.patch(`/inventory/${editingItemId}`, formData);
      } else {
        await apiClient.post("/inventory", formData);
      }
      setIsFormOpen(false);
      await Promise.all([loadItems(), loadFolders()]);
    } catch (error) {
      setFormError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!itemToDelete) {
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await apiClient.delete(`/inventory/${itemToDelete.id}`, {
        params: deleteEverywhere ? { everywhere: "true" } : undefined,
      });
      setItemToDelete(null);
      setDeleteEverywhere(false);
      await Promise.all([loadItems(), loadFolders()]);
    } catch (error) {
      // Lo tiene un tecnico o esta en un proyecto: Administrador/Gerente
      // pueden confirmar de nuevo para quitarlo de todo lado.
      const code = axios.isAxiosError(error) ? (error.response?.data as { errorCode?: string } | undefined)?.errorCode : undefined;
      if (!deleteEverywhere && canDeleteEverywhere && code && IN_USE_CODES.includes(code)) {
        setDeleteEverywhere(true);
        return;
      }
      setDeleteError(translateApiError(t, error));
    } finally {
      setIsDeleting(false);
    }
  }

  function startSelection(itemId: string) {
    setIsSelectionMode(true);
    setSelectedItemIds((previous) => new Set(previous).add(itemId));
  }

  function cancelSelection() {
    setIsSelectionMode(false);
    setSelectedItemIds(new Set());
    setMoveTargetId("");
    setMoveError(null);
  }

  function clearLongPress() {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    longPressStart.current = null;
  }

  /** Dejar presionado un item (medio segundo) entra al modo seleccion. */
  function handleTilePointerDown(event: React.PointerEvent, itemId: string) {
    if (!canManage || isSelectionMode || (event.target as HTMLElement).closest(".kebab")) {
      return;
    }
    longPressStart.current = { x: event.clientX, y: event.clientY };
    longPressTimer.current = window.setTimeout(() => {
      suppressNextClick.current = true;
      startSelection(itemId);
      clearLongPress();
    }, 500);
  }

  function handleTilePointerMove(event: React.PointerEvent) {
    const start = longPressStart.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      clearLongPress();
    }
  }

  function toggleSelected(itemId: string) {
    setSelectedItemIds((previous) => {
      const next = new Set(previous);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  async function handleMove() {
    setMoveError(null);
    try {
      await apiClient.post("/inventory/move", { itemIds: [...selectedItemIds], folderId: moveTargetId });
      setSelectedItemIds(new Set());
      setMoveTargetId("");
      await Promise.all([loadItems(), loadFolders()]);
    } catch (error) {
      setMoveError(translateApiError(t, error));
    }
  }

  const visibleItems = (items ?? []).filter((item) => {
    const needle = search.trim().toLowerCase();
    return !needle || item.name.toLowerCase().includes(needle) || (item.notes ?? "").toLowerCase().includes(needle);
  });

  const itemForm = canManage && isFormOpen && (
    <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{editingItemId ? t("editFormTitle", { ns: "inventory" }) : t("createFormTitle", { ns: "inventory" })}</h2>
      <label>
        {t("nameLabel", { ns: "inventory" })}
        <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required minLength={1} />
      </label>
      <label>
        {t("folderLabel", { ns: "inventory" })}
        <select value={form.folderId} onChange={(event) => setForm({ ...form, folderId: event.target.value })}>
          {(folders ?? []).map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("typeLabel", { ns: "inventory" })}
        <select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as InventoryItemType })}>
          {INVENTORY_ITEM_TYPES.map((value) => (
            <option key={value} value={value}>
              {translateStatus(t, "inventory", "itemType", value)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("unitLabel", { ns: "inventory" })}
        <input
          value={form.unit}
          onChange={(event) => setForm({ ...form, unit: event.target.value })}
          placeholder={t("unitPlaceholder", { ns: "inventory" })}
          required
        />
      </label>
      <label>
        {t("stockQuantityLabel", { ns: "inventory" })}
        <input
          type="number"
          min="0"
          step="1"
          value={form.stockQuantity}
          onChange={(event) => setForm({ ...form, stockQuantity: event.target.value })}
          required
        />
      </label>
      <label>
        {t("priceLabel", { ns: "inventory" })}
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={form.price}
          onChange={(event) => setForm({ ...form, price: event.target.value })}
        />
      </label>
      <label>
        {t("lowStockThresholdLabel", { ns: "inventory" })}
        <input
          type="number"
          min="0"
          step="1"
          value={form.lowStockThreshold}
          onChange={(event) => setForm({ ...form, lowStockThreshold: event.target.value })}
          placeholder={t("lowStockThresholdPlaceholder", { ns: "inventory" })}
        />
      </label>
      <label>
        {t("notesLabel", { ns: "inventory" })}
        <textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
      </label>
      <div className="photo-field">
        <span>{t("photoLabel", { ns: "inventory" })}</span>
        <PhotoInput onChange={setPhoto} />
      </div>
      {photo && <MediaFilePreview file={photo} />}
      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t("saving", { ns: "inventory" }) : t("save", { ns: "inventory" })}
        </button>
        <button type="button" onClick={() => setIsFormOpen(false)}>
          {t("actions.cancel", { ns: "common" })}
        </button>
      </div>
    </form>
  );

  // ---- Vista de carpetas ----
  if (!selectedFolderId) {
    return (
      <div className="inventory-page">
        <PageHeader title={t("title", { ns: "inventory" })}>
          {canManage && (
            <button type="button" onClick={() => openFolderForm()}>
              {t("newFolderButton", { ns: "inventory" })}
            </button>
          )}
        </PageHeader>

        {canManage && isFolderFormOpen && (
          <form className="inline-form" onSubmit={(event) => void handleFolderSubmit(event)}>
            <h2>{editingFolderId ? t("renameFolderTitle", { ns: "inventory" }) : t("newFolderTitle", { ns: "inventory" })}</h2>
            <label>
              {t("folderNameLabel", { ns: "inventory" })}
              <input value={folderName} onChange={(event) => setFolderName(event.target.value)} required maxLength={60} autoFocus />
            </label>
            <IconPicker
              emoji={folderEmoji}
              onEmojiChange={setFolderEmoji}
              defaultIcon="📁"
              photoFile={folderPhoto}
              onPhotoFileChange={setFolderPhoto}
              existingPhotoUrl={editingFolderPhotoUrl}
              photoRemoved={folderPhotoRemoved}
              onRemoveExistingPhoto={() => setFolderPhotoRemoved(true)}
            />
            {folderError && (
              <p className="form-error" role="alert">
                {folderError}
              </p>
            )}
            <div className="form-actions">
              <button type="submit">{t("save", { ns: "inventory" })}</button>
              <button type="button" onClick={() => setIsFolderFormOpen(false)}>
                {t("actions.cancel", { ns: "common" })}
              </button>
            </div>
          </form>
        )}

        {loadError && (
          <p className="form-error" role="alert">
            {loadError}
          </p>
        )}

        {!folders && !loadError && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

        {canManage && <StockReportButtons scope="general" label={t("generalReport", { ns: "stock" })} />}

        {folders && (
          <ul className="folder-grid">
            {canManage && (
              <>
                <li className="folder-card">
                  <Link to="/inventory/projects" className="folder-card__open">
                    <span className="folder-card__icon" aria-hidden="true">
                      <ClipboardList size={30} strokeWidth={1.75} />
                    </span>
                    <span className="folder-card__name">{t("projectsFolder", { ns: "stock" })}</span>
                    <span className="folder-card__count">{t("projectsFolderHint", { ns: "stock" })}</span>
                  </Link>
                </li>
                <li className="folder-card">
                  <Link to="/inventory/technicians" className="folder-card__open">
                    <span className="folder-card__icon" aria-hidden="true">
                      <HardHat size={30} strokeWidth={1.75} />
                    </span>
                    <span className="folder-card__name">{t("techniciansFolder", { ns: "stock" })}</span>
                    <span className="folder-card__count">{t("techniciansFolderHint", { ns: "stock" })}</span>
                  </Link>
                </li>
                <li className="folder-card">
                  <Link to="/inventory/movements" className="folder-card__open">
                    <span className="folder-card__icon" aria-hidden="true">
                      <ArrowLeftRight size={30} strokeWidth={1.75} />
                    </span>
                    <span className="folder-card__name">{t("movements.folder", { ns: "stock" })}</span>
                    <span className="folder-card__count">{t("movements.folderHint", { ns: "stock" })}</span>
                  </Link>
                </li>
              </>
            )}
            {folders.map((folder) => (
              <li key={folder.id} className="folder-card">
                <button type="button" className="folder-card__open" onClick={() => openFolder(folder.id)}>
                  <span className="folder-card__icon" aria-hidden="true">
                    {/* Devoluciones por aceptar: el puntico va en la carpeta Deposito. */}
                    {folder.isDeposit && canManage && alertCounts.depositReturns > 0 && (
                      <span className="unread-badge">{alertCounts.depositReturns > 9 ? "9+" : alertCounts.depositReturns}</span>
                    )}
                    {folder.photoUrl ? (
                      <img src={thumbnailUrl(folder.photoUrl)} alt="" className="folder-card__photo" loading="lazy" />
                    ) : (
                      folder.emoji || (folder.isDeposit ? <Warehouse size={30} strokeWidth={1.75} /> : <Folder size={30} strokeWidth={1.75} />)
                    )}
                  </span>
                  <span className="folder-card__name">{folder.name}</span>
                  <span className="folder-card__count">{t("itemCount", { ns: "inventory", count: folder.itemCount })}</span>
                </button>
                {canManage && !folder.isDeposit && (
                  <KebabMenu
                    className="folder-card__menu"
                    label={t("menuLabel", { ns: "inventory", name: folder.name })}
                    items={[
                      { key: "edit", label: t("actions.edit", { ns: "common" }), onSelect: () => openFolderForm(folder) },
                      { key: "delete", label: t("actions.delete", { ns: "common" }), onSelect: () => setFolderToDelete(folder), danger: true },
                    ]}
                  />
                )}
              </li>
            ))}
          </ul>
        )}

        {folderToDelete && (
          <ConfirmDialog
            title={t("deleteFolderTitle", { ns: "inventory" })}
            message={
              folderToDelete.itemCount > 0
                ? t("deleteFolderWithItemsMessage", { ns: "inventory", name: folderToDelete.name, count: folderToDelete.itemCount })
                : t("deleteFolderMessage", { ns: "inventory", name: folderToDelete.name })
            }
            confirmLabel={t("actions.delete", { ns: "common" })}
            isConfirming={isDeletingFolder}
            error={deleteFolderError}
            onConfirm={() => void handleDeleteFolder()}
            onCancel={() => {
              setFolderToDelete(null);
              setDeleteFolderError(null);
            }}
          />
        )}
      </div>
    );
  }

  // ---- Vista de una carpeta: cuadricula de items ----
  return (
    <div className="inventory-page">
      <PageHeader
        title={selectedFolder?.name ?? t("title", { ns: "inventory" })}
        back={{ to: "/inventory", label: t("backToFolders", { ns: "stock" }) }}
      >
        {canManage && <button type="button" onClick={openCreateForm}>{t("createButton", { ns: "inventory" })}</button>}
        {canManage && (
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              setIsFormOpen(false);
              setIsPurchaseOpen(false);
              setIsBulkOpen((open) => !open);
            }}
          >
            {t("bulkButton", { ns: "inventory" })}
          </button>
        )}
        {canManage && selectedFolder?.isDeposit && (
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              setIsFormOpen(false);
              setIsBulkOpen(false);
              setIsDeliverOpen(false);
              setIsDeliverToolOpen(false);
              setIsPurchaseOpen((open) => !open);
            }}
          >
            {t("purchase.button", { ns: "stock" })}
          </button>
        )}
      </PageHeader>

      <nav className="inventory-breadcrumb" aria-label="breadcrumb">
        <button type="button" className="link-button" onClick={() => openFolder(null)}>
          {t("allFolders", { ns: "inventory" })}
        </button>
        <span aria-hidden="true"> › </span>
        <span>{selectedFolder?.name}</span>
      </nav>

      {/* Los formularios de crear arriba, donde se ven al tocar el boton. */}
      {itemForm}
      {canManage && isBulkOpen && (
        <BulkItemsForm
          folders={folders ?? []}
          defaultFolderId={selectedFolderId ?? ""}
          onSaved={() => Promise.all([loadItems(), loadFolders()]).then(() => undefined)}
          onClose={() => setIsBulkOpen(false)}
        />
      )}
      {canManage && isPurchaseOpen && (
        <AddPurchasePanel
          onDone={() => void Promise.all([loadItems(), loadFolders()])}
          onCancel={() => setIsPurchaseOpen(false)}
        />
      )}

      <InventorySearchBar
        value={search}
        onChange={setSearch}
        placeholder={t("searchPlaceholder", { ns: "inventory" })}
        filterValue={typeFilter}
        onFilterChange={(value) => setTypeFilter(value as InventoryItemType | "")}
        filterLabel={t("typeFilterLabel", { ns: "inventory" })}
        filterOptions={[
          { value: "", label: t("typeFilterAll", { ns: "inventory" }) },
          ...INVENTORY_ITEM_TYPES.map((value) => ({ value, label: translateStatus(t, "inventory", "itemType", value) })),
        ]}
      />

      {canManage && (
        <div className="stock-folder-tools">
          <StockReportButtons scope="folder" id={selectedFolderId} />
          {selectedFolder?.isDeposit && (
            <>
              <button
                type="button"
                onClick={() => {
                  setIsDeliverToolOpen(false);
                  setIsPurchaseOpen(false);
                  setIsDeliverOpen((open) => !open);
                }}
              >
                {t("deliverButton", { ns: "stock" })}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDeliverOpen(false);
                  setIsPurchaseOpen(false);
                  setIsDeliverToolOpen((open) => !open);
                }}
              >
                {t("deliverToolButton", { ns: "stock" })}
              </button>
              <Link to="/inventory/movements" className="button-like">
                {t("movements.title", { ns: "stock" })}
              </Link>
            </>
          )}
        </div>
      )}

      {canManage && isDeliverOpen && (
        <DeliverMaterialPanel
          onDone={() => {
            setInTransitKey((key) => key + 1);
            void Promise.all([loadItems(), loadFolders()]);
          }}
          onCancel={() => setIsDeliverOpen(false)}
        />
      )}

      {canManage && selectedFolder?.isDeposit && (
        <>
          {/* Lo pendiente por aceptar: plegable y por tecnico, para no tapar los items. */}
          <DepositReturnsSection onChanged={() => void Promise.all([loadItems(), loadFolders()])} />
          <InTransitDeliveries
            refreshKey={inTransitKey}
            onChanged={() => void Promise.all([loadItems(), loadFolders()])}
          />
        </>
      )}

      {canManage && isDeliverToolOpen && (
        <DeliverToolPanel
          onDone={() => void Promise.all([loadItems(), loadFolders()])}
          onCancel={() => setIsDeliverToolOpen(false)}
        />
      )}

      {canManage && isSelectionMode && (
        <div className="inventory-move-bar">
          <span>{t("selectedCount", { ns: "inventory", count: selectedItemIds.size })}</span>
          <select value={moveTargetId} onChange={(event) => setMoveTargetId(event.target.value)}>
            <option value="">{t("moveTo", { ns: "inventory" })}</option>
            {(folders ?? [])
              .filter((folder) => folder.id !== selectedFolderId)
              .map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
          </select>
          <button type="button" disabled={!moveTargetId || selectedItemIds.size === 0} onClick={() => void handleMove()}>
            {t("moveButton", { ns: "inventory" })}
          </button>
          <button type="button" onClick={cancelSelection}>
            {t("cancelSelection", { ns: "inventory" })}
          </button>
          {moveError && (
            <p className="form-error" role="alert">
              {moveError}
            </p>
          )}
        </div>
      )}


      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading &&
        !loadError &&
        items &&
        (visibleItems.length === 0 ? (
          <p>{t("empty", { ns: "inventory" })}</p>
        ) : (
          <ul className="inventory-grid">
            {visibleItems.map((item) => (
              <li
                key={item.id}
                className={`inventory-tile${selectedItemIds.has(item.id) ? " inventory-tile--selected" : ""}`}
                onPointerDown={(event) => handleTilePointerDown(event, item.id)}
                onPointerMove={handleTilePointerMove}
                onPointerUp={clearLongPress}
                onPointerLeave={clearLongPress}
                onPointerCancel={clearLongPress}
                onContextMenu={canManage ? (event) => event.preventDefault() : undefined}
              >
                {canManage && isSelectionMode && (
                  <input
                    type="checkbox"
                    className="inventory-tile__select"
                    checked={selectedItemIds.has(item.id)}
                    onChange={() => toggleSelected(item.id)}
                    aria-label={t("selectItem", { ns: "inventory", name: item.name })}
                  />
                )}
                {canManage && !isSelectionMode && (
                  <KebabMenu
                    className="inventory-tile__menu"
                    label={t("menuLabel", { ns: "inventory", name: item.name })}
                    items={[
                      ...(item.type === "HERRAMIENTA"
                        ? [{ key: "history", label: t("historyButton", { ns: "inventory" }), to: `/inventory/${item.id}/history` }]
                        : []),
                      { key: "edit", label: t("actions.edit", { ns: "common" }), onSelect: () => openEditForm(item) },
                      { key: "select", label: t("selectOption", { ns: "inventory" }), onSelect: () => startSelection(item.id) },
                      { key: "delete", label: t("actions.delete", { ns: "common" }), onSelect: () => setItemToDelete(item), danger: true },
                    ]}
                  />
                )}
                {item.photoUrl ? (
                  <MediaThumb
                    url={item.photoUrl}
                    alt={item.name}
                    onClick={() => {
                      if (suppressNextClick.current) {
                        suppressNextClick.current = false;
                        return;
                      }
                      // En modo seleccion tocar la foto marca/desmarca; si no, la amplia.
                      if (isSelectionMode) {
                        toggleSelected(item.id);
                        return;
                      }
                      setLightboxMedia({ url: item.photoUrl as string, alt: item.name });
                    }}
                  />
                ) : (
                  <div className="inventory-tile__placeholder" aria-hidden="true">
                    {item.type === "HERRAMIENTA" ? "🛠️" : "📦"}
                  </div>
                )}
                <span className="inventory-tile__name">{item.name}</span>
                {item.notes && <span className="inventory-tile__description">{item.notes}</span>}
                <div className="inventory-tile__facts">
                  <span>
                    {item.stockQuantity} {item.unit}
                  </span>
                  {item.price != null && <span>{formatCurrency(item.price)}</span>}
                </div>
                {isLowStock(item) && (
                  <span className="status-badge status-badge--warning">{t("lowStockBadge", { ns: "inventory" })}</span>
                )}
              </li>
            ))}
          </ul>
        ))}

      {itemToDelete && (
        <ConfirmDialog
          title={t("deleteTitle", { ns: "inventory" })}
          message={
            deleteEverywhere
              ? t("deleteEverywhereMessage", { ns: "inventory", name: itemToDelete.name })
              : t("deleteMessage", { ns: "inventory", name: itemToDelete.name })
          }
          confirmLabel={deleteEverywhere ? t("deleteEverywhereConfirm", { ns: "inventory" }) : t("actions.delete", { ns: "common" })}
          isConfirming={isDeleting}
          error={deleteError}
          onConfirm={() => void handleDelete()}
          onCancel={() => {
            setItemToDelete(null);
            setDeleteError(null);
            setDeleteEverywhere(false);
          }}
        />
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
