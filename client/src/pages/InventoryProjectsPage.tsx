import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PageHeader } from "../components/PageHeader";
import { StockReportButtons } from "../components/StockReportButtons";
import type { MaterialUsage, ProjectUsageDetail, ProjectUsageSummary } from "../types/stock";
import { formatCurrency } from "../utils/formatCurrency";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** Carpeta "Proyectos": el material que los trabajadores marcaron como usado
 * en cada proyecto. La Mercaderista puede corregir cantidades o borrar un
 * registro (el stock de origen se ajusta solo). */
export function InventoryProjectsPage() {
  const { t } = useTranslation(["stock", "common"]);
  const { projectId } = useParams<{ projectId: string }>();

  const [projects, setProjects] = useState<ProjectUsageSummary[] | null>(null);
  const [detail, setDetail] = useState<ProjectUsageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editQuantity, setEditQuantity] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const [toDelete, setToDelete] = useState<MaterialUsage | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      if (projectId) {
        const response = await apiClient.get<ProjectUsageDetail>(`/stock/views/projects/${projectId}`);
        setDetail(response.data);
      } else {
        const response = await apiClient.get<{ projects: ProjectUsageSummary[] }>("/stock/views/projects");
        setProjects(response.data.projects);
      }
    } catch (loadError) {
      setError(translateApiError(t, loadError));
    }
  }

  useEffect(() => {
    setDetail(null);
    setEditingId(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleSaveEdit(usage: MaterialUsage) {
    setEditError(null);
    try {
      await apiClient.patch(`/stock/usages/${usage.id}`, { quantity: Number(editQuantity) });
      setEditingId(null);
      await load();
    } catch (saveError) {
      setEditError(translateApiError(t, saveError));
    }
  }

  async function handleDelete() {
    if (!toDelete) {
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await apiClient.delete(`/stock/usages/${toDelete.id}`);
      setToDelete(null);
      await load();
    } catch (removeError) {
      setDeleteError(translateApiError(t, removeError));
    } finally {
      setIsDeleting(false);
    }
  }

  if (!projectId) {
    return (
      <div className="inventory-page">
        <PageHeader
          title={t("projectsTitle", { ns: "stock" })}
          back={{ to: "/inventory", label: t("backToFolders", { ns: "stock" }) }}
        />
        <nav className="inventory-breadcrumb">
          <Link to="/inventory">{t("backToFolders", { ns: "stock" })}</Link>
          <span aria-hidden="true"> › </span>
          <span>{t("projectsTitle", { ns: "stock" })}</span>
        </nav>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {projects && projects.length === 0 && <p>{t("noProjects", { ns: "stock" })}</p>}
        {projects && (
          <ul className="folder-grid">
            {projects.map((project) => (
              <li key={project.id} className="folder-card">
                <Link to={`/inventory/projects/${project.id}`} className="folder-card__open">
                  <span className="folder-card__icon" aria-hidden="true">
                    📋
                  </span>
                  <span className="folder-card__name">{project.name}</span>
                  <span className="folder-card__count">{t("lineCount", { ns: "stock", count: project.lineCount })}</span>
                  {project.totalCost > 0 && <span className="folder-card__count">{formatCurrency(project.totalCost)}</span>}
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
      <PageHeader
        title={detail?.project.name ?? t("projectsTitle", { ns: "stock" })}
        back={{ to: "/inventory/projects", label: t("projectsTitle", { ns: "stock" }) }}
      />
      <nav className="inventory-breadcrumb">
        <Link to="/inventory">{t("backToFolders", { ns: "stock" })}</Link>
        <span aria-hidden="true"> › </span>
        <Link to="/inventory/projects">{t("backToProjects", { ns: "stock" })}</Link>
        <span aria-hidden="true"> › </span>
        <span>{detail?.project.name}</span>
      </nav>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <StockReportButtons scope="project" id={projectId} />

      {detail && (
        <>
          {detail.totalCost > 0 && (
            <p className="card-description">{t("totalCost", { ns: "stock", amount: formatCurrency(detail.totalCost) })}</p>
          )}

          <section>
            <h2 className="section-label">{t("totalsTitle", { ns: "stock" })}</h2>
            {detail.totals.length === 0 ? (
              <p className="form-hint">{t("usageEmpty", { ns: "stock" })}</p>
            ) : (
              <ul className="request-lines">
                {detail.totals.map((entry) => (
                  <li key={entry.item.id}>
                    <strong>
                      {entry.quantity} {entry.item.unit}
                    </strong>{" "}
                    — {entry.item.name}
                    {entry.cost > 0 ? ` · ${formatCurrency(entry.cost)}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {detail.usages.length > 0 && (
            <section>
              <h2 className="section-label">{t("usageTitle", { ns: "stock" })}</h2>
              <ul className="card-list">
                {detail.usages.map((usage) => (
                  <li key={usage.id} className="card">
                    <div className="card-header">
                      <span className="card-title">{usage.item.name}</span>
                      <span className="status-badge">
                        {usage.quantity} {usage.item.unit}
                      </span>
                    </div>
                    <span className="card-meta">
                      {formatDate(usage.createdAt)} · {t("usedBy", { ns: "stock", name: usage.usedBy?.name })}
                    </span>
                    {usage.activity && (
                      <span className="card-meta">{t("activityLabel", { ns: "stock", title: usage.activity.title })}</span>
                    )}
                    <span className="card-meta">
                      {usage.source === "VEHICLE"
                        ? t("sourceVehicle", { ns: "stock", plate: usage.vehicle?.plate ?? "" })
                        : usage.source === "DEPOSIT"
                          ? t("sourceDeposit", { ns: "stock" })
                          : t("sourcePersonal", { ns: "stock" })}
                    </span>
                    {usage.note && <p className="card-description">{usage.note}</p>}
                    {usage.editedBy && (
                      <span className="card-meta">{t("editedBy", { ns: "stock", name: usage.editedBy.name })}</span>
                    )}

                    {editingId === usage.id ? (
                      <div className="inline-form">
                        <label>
                          {t("quantityLabel", { ns: "stock" })}
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={editQuantity}
                            onChange={(event) => setEditQuantity(event.target.value)}
                          />
                        </label>
                        {editError && (
                          <p className="form-error" role="alert">
                            {editError}
                          </p>
                        )}
                        <div className="form-actions">
                          <button type="button" onClick={() => void handleSaveEdit(usage)}>
                            {t("saveUsage", { ns: "stock" })}
                          </button>
                          <button type="button" onClick={() => setEditingId(null)}>
                            {t("actions.cancel", { ns: "common" })}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="card-actions">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(usage.id);
                            setEditQuantity(String(usage.quantity));
                            setEditError(null);
                          }}
                        >
                          {t("actions.edit", { ns: "common" })}
                        </button>
                        <button type="button" className="danger-button" onClick={() => setToDelete(usage)}>
                          {t("actions.delete", { ns: "common" })}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {toDelete && (
        <ConfirmDialog
          title={t("deleteUsageTitle", { ns: "stock" })}
          message={t("deleteUsageMessage", { ns: "stock", name: toDelete.usedBy?.name })}
          confirmLabel={t("actions.delete", { ns: "common" })}
          isConfirming={isDeleting}
          error={deleteError}
          onConfirm={() => void handleDelete()}
          onCancel={() => {
            setToDelete(null);
            setDeleteError(null);
          }}
        />
      )}
    </div>
  );
}
