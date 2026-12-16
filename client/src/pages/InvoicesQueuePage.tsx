import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { FilterBar } from "../components/FilterBar";
import { HistoryFilters } from "../components/HistoryFilters";
import { InvoiceQueueItem } from "../components/InvoiceQueueItem";
import { PageHeader } from "../components/PageHeader";
import { ProjectPicker } from "../components/ProjectPicker";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isManagerRole, isTopManagerRole } from "../types/auth";
import type { Client } from "../types/client";
import { INVOICE_STATUSES } from "../types/invoice";
import type { InvoiceStatus, InvoiceWithProject } from "../types/invoice";
import type { Project } from "../types/project";
import { arubaDayKey, EMPTY_HISTORY_FILTER, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";

type StatusFilter = "ALL" | InvoiceStatus;

export function InvoicesQueuePage() {
  const { t } = useTranslation(["invoices", "projects", "common"]);
  const { user } = useAuth();
  const [searchParams] = useSearchParams();

  // Gestion (subir/aprobar/devolver/resubir) exclusiva de Administrador/
  // Gerente; Supervisor entra a la misma pantalla pero de solo lectura (ver
  // InvoiceQueueItem) — mismo criterio de dinero que ya regia antes de
  // centralizar esto aca.
  const canManage = Boolean(user && isTopManagerRole(user.role));

  const initialProjectId = searchParams.get("projectId") ?? "";
  // Si se llega con un proyecto ya elegido (ej. desde ProjectDetailPage),
  // se muestra su historial completo en vez de arrancar filtrado a solo
  // pendientes — es mas util ver "todas las facturas de este proyecto".
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialProjectId ? "ALL" : "PENDIENTE_REVISION");
  const [projectFilter, setProjectFilter] = useState(initialProjectId);
  const [clientFilter, setClientFilter] = useState("");
  // Calendario del mes (como el resto de historiales): cuenta cuantas
  // facturas se subieron cada dia y al tocar un dia deja solo esas.
  const [historyFilter, setHistoryFilter] = useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);

  const [projects, setProjects] = useState<Project[] | null>(null);
  const [clients, setClients] = useState<Client[] | null>(null);
  const [filtersError, setFiltersError] = useState<string | null>(null);

  const [invoices, setInvoices] = useState<InvoiceWithProject[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const [isUploadFormOpen, setIsUploadFormOpen] = useState(false);
  const [uploadProjectId, setUploadProjectId] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadNote, setUploadNote] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  async function loadFilterOptions() {
    setFiltersError(null);
    try {
      const [projectsResponse, clientsResponse] = await Promise.all([
        apiClient.get<{ projects: Project[] }>("/projects"),
        apiClient.get<{ clients: Client[] }>("/clients"),
      ]);
      setProjects(projectsResponse.data.projects);
      setClients(clientsResponse.data.clients);
    } catch (error) {
      setFiltersError(translateApiError(t, error));
    }
  }

  async function loadInvoices() {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await apiClient.get<{ invoices: InvoiceWithProject[] }>("/invoices", {
        params: {
          status: statusFilter === "ALL" ? undefined : statusFilter,
          projectId: projectFilter || undefined,
          clientId: clientFilter || undefined,
        },
      });
      setInvoices(response.data.invoices);
    } catch (error) {
      setErrorMessage(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadFilterOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadInvoices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, projectFilter, clientFilter]);

  const visibleInvoices = (invoices ?? []).filter((invoice) =>
    matchesHistory(historyFilter, arubaDayKey(invoice.createdAt), [
      invoice.project.name,
      invoice.uploadedBy.name,
      invoice.reviewComment,
      invoice.note,
    ]),
  );

  if (!user) {
    return null;
  }

  if (!isManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  function handleReviewed(updated: InvoiceWithProject) {
    setInvoices((current) => {
      if (!current) {
        return current;
      }
      if (statusFilter !== "ALL" && updated.status !== statusFilter) {
        return current.filter((invoice) => invoice.id !== updated.id);
      }
      return current.map((invoice) => (invoice.id === updated.id ? updated : invoice));
    });
  }

  function handleClearFilters() {
    setStatusFilter("ALL");
    setProjectFilter("");
    setClientFilter("");
    setHistoryFilter(EMPTY_HISTORY_FILTER);
  }

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!uploadProjectId) {
      setUploadError(t("projectRequired", { ns: "invoices" }));
      return;
    }
    if (!uploadFile) {
      setUploadError(t("errors.api.FILE_REQUIRED", { ns: "common" }));
      return;
    }
    setUploadError(null);
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("projectId", uploadProjectId);
      formData.append("file", uploadFile);
      if (uploadNote.trim()) {
        formData.append("note", uploadNote.trim());
      }
      await apiClient.post("/invoices", formData);
      setUploadProjectId(null);
      setUploadFile(null);
      setUploadNote("");
      setIsUploadFormOpen(false);
      await loadInvoices();
    } catch (error) {
      setUploadError(translateApiError(t, error));
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div className="invoices-queue-page">
      <PageHeader title={t("queueTitle", { ns: "invoices" })} back={{}}>
        {canManage && (
          <button type="button" onClick={() => setIsUploadFormOpen((open) => !open)}>
            {t("uploadButton", { ns: "invoices" })}
          </button>
        )}
      </PageHeader>

      {canManage && isUploadFormOpen && (
        <form className="inline-form" onSubmit={(event) => void handleUpload(event)}>
          <h2>{t("uploadFormTitle", { ns: "invoices" })}</h2>
          <label>
            {t("projectLabel", { ns: "invoices" })}
            <ProjectPicker value={uploadProjectId} onChange={(projectId) => setUploadProjectId(projectId)} />
          </label>
          <label>
            {t("fileLabel", { ns: "invoices" })}
            <input
              type="file"
              accept="application/pdf"
              onChange={(event: ChangeEvent<HTMLInputElement>) => setUploadFile(event.target.files?.[0] ?? null)}
              required
            />
          </label>
          <label>
            {t("noteLabel", { ns: "invoices" })}
            <textarea
              value={uploadNote}
              onChange={(event) => setUploadNote(event.target.value)}
              maxLength={1000}
              rows={2}
              placeholder={t("notePlaceholder", { ns: "invoices" })}
            />
          </label>
          {uploadError && (
            <p className="form-error" role="alert">
              {uploadError}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={isUploading}>
              {isUploading ? t("uploadSubmitting", { ns: "invoices" }) : t("uploadSubmit", { ns: "invoices" })}
            </button>
            <button type="button" onClick={() => setIsUploadFormOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </form>
      )}

      {filtersError && (
        <p className="form-error" role="alert">
          {filtersError}
        </p>
      )}

      <FilterBar onClear={handleClearFilters}>
        <label>
          {t("statusFilterLabel", { ns: "invoices" })}
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
            <option value="ALL">{t("statusFilterAll", { ns: "invoices" })}</option>
            {INVOICE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {translateStatus(t, "invoices", "status", status)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("projectLabel", { ns: "invoices" })}
          <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
            <option value="">{t("allProjects", { ns: "invoices" })}</option>
            {projects?.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("clientLabel", { ns: "invoices" })}
          <select value={clientFilter} onChange={(event) => setClientFilter(event.target.value)}>
            <option value="">{t("allClients", { ns: "invoices" })}</option>
            {clients?.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
      </FilterBar>

      <HistoryFilters
        value={historyFilter}
        onChange={setHistoryFilter}
        placeholder={t("searchPlaceholder", { ns: "invoices" })}
        dates={(invoices ?? []).map((invoice) => arubaDayKey(invoice.createdAt))}
      />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!isLoading &&
        !errorMessage &&
        invoices &&
        (visibleInvoices.length === 0 ? (
          <p>{invoices.length === 0 ? t("queueEmpty", { ns: "invoices" }) : t("noFilterResults", { ns: "invoices" })}</p>
        ) : (
          <ul className="card-list">
            {visibleInvoices.map((invoice) => (
              <InvoiceQueueItem key={invoice.id} invoice={invoice} onReviewed={handleReviewed} />
            ))}
          </ul>
        ))}
    </div>
  );
}
