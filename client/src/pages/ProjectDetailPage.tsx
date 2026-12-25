import { activityStatusBadgeClass } from "../types/activity";
import { ActivityHelpPanel } from "../components/ActivityHelpPanel";
import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { MessageCircle, Receipt, Wallet } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { ActivityCreateForm } from "../components/ActivityCreateForm";
import { ActivityTimeLine } from "../components/ActivityTimeLine";
import { HistoryFilters } from "../components/HistoryFilters";
import { AssignWorkersPanel } from "../components/AssignWorkersPanel";
import { ClientPicker } from "../components/ClientPicker";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { KebabMenu } from "../components/KebabMenu";
import { MediaFilePreview } from "../components/MediaFilePreview";
import { MediaLightbox } from "../components/MediaLightbox";
import type { LightboxMedia } from "../components/MediaLightbox";
import { MediaThumb } from "../components/MediaThumb";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isManagerRole, isTopManagerRole } from "../types/auth";
import { PROJECT_PRIORITIES, PROJECT_PROPERTY_TYPES, PROJECT_SECTORS, PROJECT_WORK_TYPES } from "../types/project";
import type { ProjectDetail } from "../types/project";
import { ACTIVITY_CATEGORIES } from "../types/activity";
import type { Activity, ActivityCategory } from "../types/activity";
import { arubaDayKey, EMPTY_HISTORY_FILTER, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";
import { isValidGoogleMapsUrl, resolveMapsUrl } from "../utils/mapsUrl";
import { downloadReportExport } from "../utils/reportExport";
import type { ReportExportFormat } from "../utils/reportExport";
import { shortPersonName } from "../utils/personName";

interface ProjectEditFormState {
  name: string;
  description: string;
  clientId: string | null;
  address: string;
  mapsUrl: string;
  sector: string;
  accessNotes: string;
  propertyType: string;
  workType: string;
  priority: string;
  electricalPlansUrl: string;
}

function projectToFormState(project: ProjectDetail): ProjectEditFormState {
  return {
    name: project.name,
    description: project.description ?? "",
    clientId: project.clientId,
    address: project.address ?? "",
    mapsUrl: project.mapsUrl ?? "",
    sector: project.sector ?? "",
    accessNotes: project.accessNotes ?? "",
    propertyType: project.propertyType ?? "",
    workType: project.workType ?? "",
    priority: project.priority ?? "MEDIA",
    electricalPlansUrl: project.electricalPlansUrl ?? "",
  };
}

interface ActivityEditFormState {
  title: string;
  description: string;
  scheduledDate: string;
  category: ActivityCategory | "";
  referenceImage: File | null;
}

/** Valor para <input type="datetime-local">, en hora local del navegador. */
function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatScheduledDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// OMITIDA reusa el tono de "atencion" (gold-500) de otros estados que
// requieren accion (pago/factura devuelta) — para no confundirla con
// CANCELADA, que es un badge neutro.
function activityStatusBadgeClassName(status: Activity["status"]): string {
  return activityStatusBadgeClass(status);
}

export function ProjectDetailPage() {
  const { t } = useTranslation(["projects", "activities", "clients", "common"]);
  const { t: tReports } = useTranslation("reports");
  const { user } = useAuth();
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const [isFormOpen, setIsFormOpen] = useState(false);

  // Filtro de solo lectura sobre project.activities (ya cargadas completas
  // en un solo GET /projects/:id) — mismo patron que el filtro de estado de
  // ProjectsListPage, no hace falta un roundtrip nuevo al backend.
  const [categoryFilter, setCategoryFilter] = useState<ActivityCategory | "">("");
  const [activityFilter, setActivityFilter] = useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);

  const [isProjectEditOpen, setIsProjectEditOpen] = useState(false);
  const [projectEditForm, setProjectEditForm] = useState<ProjectEditFormState | null>(null);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [projectEditError, setProjectEditError] = useState<string | null>(null);

  const [isProjectDeleteOpen, setIsProjectDeleteOpen] = useState(false);
  const [isDeletingProject, setIsDeletingProject] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [projectDeleteError, setProjectDeleteError] = useState<string | null>(null);

  const [editingActivityId, setEditingActivityId] = useState<string | null>(null);
  const [activityEditForm, setActivityEditForm] = useState<ActivityEditFormState | null>(null);
  const [isSavingActivity, setIsSavingActivity] = useState(false);
  const [activityEditError, setActivityEditError] = useState<string | null>(null);

  const [activityToDelete, setActivityToDelete] = useState<Activity | null>(null);
  const [isDeletingActivity, setIsDeletingActivity] = useState(false);
  const [activityDeleteError, setActivityDeleteError] = useState<string | null>(null);

  const [assigningActivityId, setAssigningActivityId] = useState<string | null>(null);

  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  async function loadProject(id: string) {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await apiClient.get<{ project: ProjectDetail }>(`/projects/${id}`);
      setProject(response.data.project);
    } catch (error) {
      setErrorMessage(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    if (projectId) {
      setCategoryFilter("");
      void loadProject(projectId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (!user || !projectId) {
    return null;
  }

  const canManage = isManagerRole(user.role);
  const canDeleteProject = isTopManagerRole(user.role);

  // Zona + buscador + mes/dia (el dia programado; si no tiene, el de creacion).
  const filteredActivities = project
    ? project.activities.filter(
        (activity) =>
          (!categoryFilter || activity.category === categoryFilter) &&
          matchesHistory(activityFilter, arubaDayKey(activity.scheduledDate ?? activity.createdAt), [
            activity.title,
            activity.description,
            ...(activity.assignments ?? []).map((assignment) => assignment.user.name),
          ]),
      )
    : [];

  async function handleProjectExport(format: ReportExportFormat) {
    setExportError(null);
    const message = await downloadReportExport(tReports, "project", projectId ?? "", format);
    if (message) {
      setExportError(message);
    }
  }

  function openProjectEdit() {
    if (!project) {
      return;
    }
    setProjectEditError(null);
    setProjectEditForm(projectToFormState(project));
    setIsProjectEditOpen(true);
  }

  async function handleUpdateProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectEditForm || !projectId) {
      return;
    }
    if (projectEditForm.mapsUrl && !isValidGoogleMapsUrl(projectEditForm.mapsUrl)) {
      setProjectEditError(t("create.mapsUrlInvalid", { ns: "projects" }));
      return;
    }
    setProjectEditError(null);
    setIsSavingProject(true);
    try {
      await apiClient.patch(`/projects/${projectId}`, {
        name: projectEditForm.name,
        description: projectEditForm.description || undefined,
        clientId: projectEditForm.clientId,
        address: projectEditForm.address,
        mapsUrl: projectEditForm.mapsUrl || null,
        sector: projectEditForm.sector || undefined,
        accessNotes: projectEditForm.accessNotes || undefined,
        propertyType: projectEditForm.propertyType,
        workType: projectEditForm.workType,
        priority: projectEditForm.priority,
        electricalPlansUrl: projectEditForm.electricalPlansUrl || undefined,
      });
      setIsProjectEditOpen(false);
      await loadProject(projectId);
    } catch (error) {
      setProjectEditError(translateApiError(t, error));
    } finally {
      setIsSavingProject(false);
    }
  }

  async function handleDeleteProject() {
    if (!projectId) {
      return;
    }
    setProjectDeleteError(null);
    setIsDeletingProject(true);
    try {
      await apiClient.delete(`/projects/${projectId}`);
      navigate("/projects");
    } catch (error) {
      setProjectDeleteError(translateApiError(t, error));
    } finally {
      setIsDeletingProject(false);
    }
  }

  function openActivityEdit(activity: Activity) {
    setActivityEditError(null);
    setActivityEditForm({
      title: activity.title,
      description: activity.description ?? "",
      scheduledDate: toDatetimeLocalValue(activity.scheduledDate),
      category: activity.category ?? "",
      referenceImage: null,
    });
    setEditingActivityId(activity.id);
  }

  function handleActivityEditImageChange(event: ChangeEvent<HTMLInputElement>) {
    setActivityEditForm((current) =>
      current ? { ...current, referenceImage: event.target.files?.[0] ?? null } : current,
    );
  }

  async function handleUpdateActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activityEditForm || !editingActivityId || !projectId) {
      return;
    }
    setActivityEditError(null);
    setIsSavingActivity(true);
    try {
      const formData = new FormData();
      formData.append("title", activityEditForm.title);
      if (activityEditForm.description) {
        formData.append("description", activityEditForm.description);
      }
      if (activityEditForm.scheduledDate) {
        formData.append("scheduledDate", new Date(activityEditForm.scheduledDate).toISOString());
      }
      if (activityEditForm.category) {
        formData.append("category", activityEditForm.category);
      }
      if (activityEditForm.referenceImage) {
        formData.append("referenceImage", activityEditForm.referenceImage);
      }
      await apiClient.patch(`/activities/${editingActivityId}`, formData);
      setEditingActivityId(null);
      setActivityEditForm(null);
      await loadProject(projectId);
    } catch (error) {
      setActivityEditError(translateApiError(t, error));
    } finally {
      setIsSavingActivity(false);
    }
  }

  async function handleDeleteActivity() {
    if (!activityToDelete || !projectId) {
      return;
    }
    setActivityDeleteError(null);
    setIsDeletingActivity(true);
    try {
      await apiClient.delete(`/activities/${activityToDelete.id}`);
      setActivityToDelete(null);
      await loadProject(projectId);
    } catch (error) {
      setActivityDeleteError(translateApiError(t, error));
    } finally {
      setIsDeletingActivity(false);
    }
  }

  return (
    <div className="project-detail-page">
      <PageHeader
        back={{ to: "/projects", label: t("title", { ns: "projects" }) }}
        content={
          project ? (
            <div>
              <h1>{project.name}</h1>
              <span className="status-badge">{translateStatus(t, "projects", "status", project.status)}</span>
            </div>
          ) : (
            <h1>{t("title", { ns: "projects" })}</h1>
          )
        }
      >
        {project && (
          <>
          <div className="card-actions project-actions-bar">
            <Link to={`/projects/${projectId}/chat`} state={{ projectName: project.name }}>
              <MessageCircle size={16} aria-hidden="true" />
              {t("detail.chatButton", { ns: "projects" })}
            </Link>
            {canManage && (
              <Link to={`/invoices?projectId=${projectId}`}>
                <Receipt size={16} aria-hidden="true" />
                {t("detail.invoicesButton", { ns: "projects" })}
              </Link>
            )}
            {canManage && (
              <Link to={`/projects/${projectId}/payments`}>
                <Wallet size={16} aria-hidden="true" />
                {t("detail.paymentsButton", { ns: "projects" })}
              </Link>
            )}
            {canManage && (
              <KebabMenu
                className="project-actions-bar__menu"
                label={t("menuLabel", { ns: "projects", name: project.name })}
                items={[
                  { key: "edit", label: t("actions.edit", { ns: "common" }), onSelect: openProjectEdit },
                  ...(canDeleteProject
                    ? [
                        {
                          key: "pdf",
                          label: tReports("export.exportPdfButton"),
                          onSelect: () => void handleProjectExport("pdf"),
                        },
                        {
                          key: "xlsx",
                          label: tReports("export.exportExcelButton"),
                          onSelect: () => void handleProjectExport("xlsx"),
                        },
                        {
                          key: "delete",
                          label: t("actions.delete", { ns: "common" }),
                          danger: true,
                          onSelect: () => setIsProjectDeleteOpen(true),
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </div>
          {exportError && (
            <p className="form-error" role="alert">
              {exportError}
            </p>
          )}
          </>
        )}
      </PageHeader>

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!isLoading && !errorMessage && project && (
        <>
          {project.description && <p className="card-description">{project.description}</p>}

          {isProjectEditOpen && projectEditForm && (
            <form className="inline-form" onSubmit={(event) => void handleUpdateProject(event)}>
              <h2>{t("edit.formTitle", { ns: "projects" })}</h2>

              <label>
                {t("create.name", { ns: "projects" })}
                <input
                  value={projectEditForm.name}
                  onChange={(event) => setProjectEditForm({ ...projectEditForm, name: event.target.value })}
                  required
                  minLength={2}
                />
              </label>
              <label>
                {t("create.description", { ns: "projects" })}
                <textarea
                  value={projectEditForm.description}
                  onChange={(event) => setProjectEditForm({ ...projectEditForm, description: event.target.value })}
                />
              </label>

              <fieldset>
                <legend>{t("create.sections.client", { ns: "projects" })}</legend>
                <label>
                  {t("create.client", { ns: "projects" })}
                  <ClientPicker
                    value={projectEditForm.clientId}
                    onChange={(id) => setProjectEditForm({ ...projectEditForm, clientId: id })}
                  />
                </label>
              </fieldset>

              <fieldset>
                <legend>{t("create.sections.location", { ns: "projects" })}</legend>
                <label>
                  {t("create.address", { ns: "projects" })}
                  <input
                    value={projectEditForm.address}
                    onChange={(event) => setProjectEditForm({ ...projectEditForm, address: event.target.value })}
                    required
                  />
                </label>
                <label>
                  {t("create.mapsUrl", { ns: "projects" })}
                  <input
                    type="url"
                    value={projectEditForm.mapsUrl}
                    onChange={(event) => setProjectEditForm({ ...projectEditForm, mapsUrl: event.target.value })}
                    placeholder={t("create.mapsUrlPlaceholder", { ns: "projects" })}
                  />
                </label>
                <label>
                  {t("create.sector", { ns: "projects" })}
                  <select
                    value={projectEditForm.sector}
                    onChange={(event) => setProjectEditForm({ ...projectEditForm, sector: event.target.value })}
                  >
                    <option value="">{t("create.sectorPlaceholder", { ns: "projects" })}</option>
                    {PROJECT_SECTORS.map((value) => (
                      <option key={value} value={value}>
                        {translateStatus(t, "projects", "sector", value)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("create.accessNotes", { ns: "projects" })}
                  <textarea
                    value={projectEditForm.accessNotes}
                    onChange={(event) => setProjectEditForm({ ...projectEditForm, accessNotes: event.target.value })}
                  />
                </label>
              </fieldset>

              <fieldset>
                <legend>{t("create.sections.work", { ns: "projects" })}</legend>
                <label>
                  {t("create.propertyType", { ns: "projects" })}
                  <select
                    value={projectEditForm.propertyType}
                    onChange={(event) =>
                      setProjectEditForm({ ...projectEditForm, propertyType: event.target.value })
                    }
                    required
                  >
                    <option value="">{t("create.propertyTypePlaceholder", { ns: "projects" })}</option>
                    {PROJECT_PROPERTY_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {translateStatus(t, "projects", "propertyType", value)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("create.workType", { ns: "projects" })}
                  <select
                    value={projectEditForm.workType}
                    onChange={(event) => setProjectEditForm({ ...projectEditForm, workType: event.target.value })}
                    required
                  >
                    <option value="">{t("create.workTypePlaceholder", { ns: "projects" })}</option>
                    {PROJECT_WORK_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {translateStatus(t, "projects", "workType", value)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("create.priority", { ns: "projects" })}
                  <select
                    value={projectEditForm.priority}
                    onChange={(event) => setProjectEditForm({ ...projectEditForm, priority: event.target.value })}
                  >
                    {PROJECT_PRIORITIES.map((value) => (
                      <option key={value} value={value}>
                        {translateStatus(t, "projects", "priority", value)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("create.electricalPlansUrl", { ns: "projects" })}
                  <input
                    type="url"
                    value={projectEditForm.electricalPlansUrl}
                    onChange={(event) =>
                      setProjectEditForm({ ...projectEditForm, electricalPlansUrl: event.target.value })
                    }
                    placeholder="https://..."
                  />
                </label>
              </fieldset>

              {projectEditError && (
                <p className="form-error" role="alert">
                  {projectEditError}
                </p>
              )}
              <div className="form-actions">
                <button type="submit" disabled={isSavingProject}>
                  {isSavingProject ? t("edit.saving", { ns: "projects" }) : t("edit.submit", { ns: "projects" })}
                </button>
                <button type="button" onClick={() => setIsProjectEditOpen(false)}>
                  {t("actions.cancel", { ns: "common" })}
                </button>
              </div>
            </form>
          )}

          <details className="project-detail-accordion">
            <summary>{t("detail.showDetails", { ns: "projects" })}</summary>

            <section>
              <h2 className="section-label">{t("detail.clientSection", { ns: "projects" })}</h2>
              {project.client ? (
                <>
                  <dl className="info-grid">
                    <div>
                      <dt>{t("create.client", { ns: "projects" })}</dt>
                      <dd>{project.client.name}</dd>
                    </div>
                    <div>
                      <dt>{t("phoneLabel", { ns: "clients" })}</dt>
                      <dd>{project.client.phone}</dd>
                    </div>
                    <div>
                      <dt>{t("emailLabel", { ns: "clients" })}</dt>
                      <dd>{project.client.email ?? t("notSpecified", { ns: "clients" })}</dd>
                    </div>
                  </dl>
                  <Link to={`/clients/${project.client.id}`} className="button-link">
                    {t("detail.viewClientButton", { ns: "projects" })}
                  </Link>
                </>
              ) : (
                <p>{t("detail.notSpecified", { ns: "projects" })}</p>
              )}
            </section>

            <section>
              <h2 className="section-label">{t("detail.locationSection", { ns: "projects" })}</h2>
              <dl className="info-grid">
                <div>
                  <dt>{t("create.address", { ns: "projects" })}</dt>
                  <dd>{project.address ?? t("detail.notSpecified", { ns: "projects" })}</dd>
                </div>
                <div>
                  <dt>{t("create.sector", { ns: "projects" })}</dt>
                  <dd>
                    {project.sector
                      ? translateStatus(t, "projects", "sector", project.sector)
                      : t("detail.notSpecified", { ns: "projects" })}
                  </dd>
                </div>
                <div>
                  <dt>{t("create.accessNotes", { ns: "projects" })}</dt>
                  <dd>{project.accessNotes ?? t("detail.notSpecified", { ns: "projects" })}</dd>
                </div>
              </dl>
              {resolveMapsUrl(project.mapsUrl, project.address) && (
                <a
                  href={resolveMapsUrl(project.mapsUrl, project.address)!}
                  target="_blank"
                  rel="noreferrer"
                  className="button-link"
                >
                  {t("detail.viewOnMapsButton", { ns: "projects" })}
                </a>
              )}
            </section>

            <section>
              <h2 className="section-label">{t("detail.workSection", { ns: "projects" })}</h2>
              <dl className="info-grid">
                <div>
                  <dt>{t("create.propertyType", { ns: "projects" })}</dt>
                  <dd>
                    {project.propertyType
                      ? translateStatus(t, "projects", "propertyType", project.propertyType)
                      : t("detail.notSpecified", { ns: "projects" })}
                  </dd>
                </div>
                <div>
                  <dt>{t("create.workType", { ns: "projects" })}</dt>
                  <dd>
                    {project.workType
                      ? translateStatus(t, "projects", "workType", project.workType)
                      : t("detail.notSpecified", { ns: "projects" })}
                  </dd>
                </div>
                <div>
                  <dt>{t("create.priority", { ns: "projects" })}</dt>
                  <dd>
                    {project.priority ? (
                      <span
                        className={
                          project.priority === "ALTA" || project.priority === "URGENTE"
                            ? "status-badge status-badge--priority-high"
                            : "status-badge"
                        }
                      >
                        {translateStatus(t, "projects", "priority", project.priority)}
                      </span>
                    ) : (
                      t("detail.notSpecified", { ns: "projects" })
                    )}
                  </dd>
                </div>
              </dl>
              {project.electricalPlansUrl && (
                <a href={project.electricalPlansUrl} target="_blank" rel="noreferrer" className="button-link">
                  {t("detail.viewPlansButton", { ns: "projects" })}
                </a>
              )}
            </section>
          </details>

          <div className="page-header">
            <h2>{t("listTitle", { ns: "activities" })}</h2>
            {canManage && (
              <button type="button" onClick={() => setIsFormOpen(true)}>
                {t("createButton", { ns: "activities" })}
              </button>
            )}
          </div>

          {project.activities.length > 1 && (
            <HistoryFilters
              value={activityFilter}
              onChange={setActivityFilter}
              placeholder={t("searchPlaceholder", { ns: "activities" })}
              dates={project.activities.map((activity) => arubaDayKey(activity.scheduledDate ?? activity.createdAt))}
            />
          )}

          {project.activities.length > 1 && (
            <label className="status-filter">
              {t("categoryFilterLabel", { ns: "activities" })}
              <select
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value as ActivityCategory | "")}
              >
                <option value="">{t("categoryFilterAll", { ns: "activities" })}</option>
                {ACTIVITY_CATEGORIES.map((value) => (
                  <option key={value} value={value}>
                    {translateStatus(t, "activities", "category", value)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* Ventana encima de todo (como en Agenda): dentro de la pagina
              quedaba debajo del calendario y parecia que el boton no hacia nada. */}
          {canManage && isFormOpen && projectId && (
            <div className="modal-overlay" role="presentation" onClick={() => setIsFormOpen(false)}>
              <ActivityCreateForm
                className="modal-panel agenda-form-panel inline-form"
                projectId={projectId}
                onCreated={async () => {
                  setIsFormOpen(false);
                  await loadProject(projectId);
                }}
                onCancel={() => setIsFormOpen(false)}
              />
            </div>
          )}

          {project.activities.length === 0 ? (
            <p>{t("empty", { ns: "activities" })}</p>
          ) : filteredActivities.length === 0 ? (
            <p>{t(categoryFilter && !activityFilter.search && !activityFilter.month && !activityFilter.day ? "noCategoryResults" : "noFilterResults", { ns: "activities" })}</p>
          ) : (
            <ul className="card-list">
              {filteredActivities.map((activity) => (
                <li key={activity.id} className="card">
                  <div className="card-header">
                    <span className="card-title">{activity.title}</span>
                    <span className="card-header-badges">
                      <span className={activityStatusBadgeClassName(activity.status)}>
                        {translateStatus(t, "common", "activityStatus", activity.status)}
                      </span>
                      {activity.category && (
                        <span className="status-badge status-badge--muted">
                          {translateStatus(t, "activities", "category", activity.category)}
                        </span>
                      )}
                    </span>
                  </div>
                  {activity.description && <p className="card-description">{activity.description}</p>}
                  {activity.scheduledDate && (
                    <span className="card-meta">
                      {t("scheduledDateMeta", { ns: "activities", date: formatScheduledDate(activity.scheduledDate) })}
                    </span>
                  )}
                  <ActivityTimeLine activity={activity} />
                  {activity.status === "OMITIDA" && activity.skipReason && (
                    <p className="card-description">
                      {t("skipReasonLabel", { ns: "activities" })}
                      {activity.skippedBy ? ` (${activity.skippedBy.name})` : ""}: {activity.skipReason}
                    </p>
                  )}
                  {activity.referenceImageUrl && (
                    <MediaThumb
                      url={activity.referenceImageUrl}
                      mediaType={activity.referenceMediaType}
                      alt={t("referenceImageAlt", { ns: "activities" })}
                      onClick={() =>
                        setLightboxMedia({
                          url: activity.referenceImageUrl as string,
                          mediaType: activity.referenceMediaType,
                          alt: t("referenceImageAlt", { ns: "activities" }),
                        })
                      }
                    />
                  )}
                  <span className="card-meta">
                    {activity.assignments.length === 0
                      ? t("unassigned", { ns: "activities" })
                      : `${t("assignedTo", { ns: "activities" })}: ${activity.assignments
                          .map((assignment) => shortPersonName(assignment.user.name))
                          .join(", ")}`}
                  </span>
                  <span className="card-meta">
                    {t("evidencesCount", { ns: "activities", count: activity._count?.evidences ?? 0 })}
                  </span>

                  {canManage && (
                    <div className="card-actions">
                      <button type="button" onClick={() => openActivityEdit(activity)}>
                        {t("actions.edit", { ns: "common" })}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssigningActivityId((current) => (current === activity.id ? null : activity.id))}
                      >
                        {t("assign.button", { ns: "activities" })}
                      </button>
                      <button type="button" className="danger-button" onClick={() => setActivityToDelete(activity)}>
                        {t("actions.delete", { ns: "common" })}
                      </button>
                    </div>
                  )}

                  {canManage && (
                    <ActivityHelpPanel
                      activity={activity}
                      onChanged={async () => {
                        if (projectId) {
                          await loadProject(projectId);
                        }
                      }}
                    />
                  )}

                  {assigningActivityId === activity.id && (
                    <AssignWorkersPanel
                      activityId={activity.id}
                      currentAssignments={activity.assignments}
                      onSaved={async () => {
                        if (projectId) {
                          await loadProject(projectId);
                        }
                      }}
                      onClose={() => setAssigningActivityId(null)}
                    />
                  )}

                  {editingActivityId === activity.id && activityEditForm && (
                    <form className="inline-form" onSubmit={(event) => void handleUpdateActivity(event)}>
                      <h2>{t("edit.formTitle", { ns: "activities" })}</h2>
                      <label>
                        {t("titleLabel", { ns: "activities" })}
                        <input
                          value={activityEditForm.title}
                          onChange={(event) =>
                            setActivityEditForm({ ...activityEditForm, title: event.target.value })
                          }
                          required
                          minLength={2}
                        />
                      </label>
                      <label>
                        {t("descriptionLabel", { ns: "activities" })}
                        <textarea
                          value={activityEditForm.description}
                          onChange={(event) =>
                            setActivityEditForm({ ...activityEditForm, description: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        {t("scheduledDateLabel", { ns: "activities" })}
                        <input
                          type="datetime-local"
                          value={activityEditForm.scheduledDate}
                          onChange={(event) =>
                            setActivityEditForm({ ...activityEditForm, scheduledDate: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        {t("categoryLabel", { ns: "activities" })}
                        <select
                          value={activityEditForm.category}
                          onChange={(event) =>
                            setActivityEditForm({
                              ...activityEditForm,
                              category: event.target.value as ActivityCategory | "",
                            })
                          }
                        >
                          <option value="">{t("categoryNone", { ns: "activities" })}</option>
                          {ACTIVITY_CATEGORIES.map((value) => (
                            <option key={value} value={value}>
                              {translateStatus(t, "activities", "category", value)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {t("referenceImageLabel", { ns: "activities" })}
                        <input type="file" accept="image/*,video/*" onChange={handleActivityEditImageChange} />
                      </label>
                      {activityEditForm.referenceImage && <MediaFilePreview file={activityEditForm.referenceImage} />}
                      {/* PENDIENTE: mismo campo de materiales necesarios que falta
                          en el form de creacion, ver comentario mas arriba. */}
                      {activityEditError && (
                        <p className="form-error" role="alert">
                          {activityEditError}
                        </p>
                      )}
                      <div className="form-actions">
                        <button type="submit" disabled={isSavingActivity}>
                          {isSavingActivity
                            ? t("edit.saving", { ns: "activities" })
                            : t("edit.submit", { ns: "activities" })}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingActivityId(null);
                            setActivityEditForm(null);
                          }}
                        >
                          {t("actions.cancel", { ns: "common" })}
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {isProjectDeleteOpen && project && (
        <ConfirmDialog
          title={t("delete.title", { ns: "projects" })}
          message={t("delete.message", { ns: "projects", name: project.name })}
          confirmLabel={t("actions.delete", { ns: "common" })}
          isConfirming={isDeletingProject}
          error={projectDeleteError}
          onConfirm={() => void handleDeleteProject()}
          onCancel={() => {
            setIsProjectDeleteOpen(false);
            setProjectDeleteError(null);
          }}
        />
      )}

      {activityToDelete && (
        <ConfirmDialog
          title={t("deleteTitle", { ns: "activities" })}
          message={t("deleteMessage", { ns: "activities", title: activityToDelete.title })}
          confirmLabel={t("actions.delete", { ns: "common" })}
          isConfirming={isDeletingActivity}
          error={activityDeleteError}
          onConfirm={() => void handleDeleteActivity()}
          onCancel={() => {
            setActivityToDelete(null);
            setActivityDeleteError(null);
          }}
        />
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}
