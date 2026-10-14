import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { translateStatus } from "../i18n/statusLabel";
import type { Activity } from "../types/activity";
import type { InventoryItem, MaterialRequest } from "../types/inventory";

const FREE_TEXT_OPTION = "__free_text__";

interface MaterialLine {
  key: number;
  itemId: string; // "" o FREE_TEXT_OPTION = texto libre
  freeText: string;
  quantity: string;
}

let nextLineKey = 1;
function emptyLine(): MaterialLine {
  return { key: nextLineKey++, itemId: "", freeText: "", quantity: "1" };
}

/** Agrupa el historial: las lineas enviadas juntas (mismo batchId) forman una
 * sola solicitud; los pedidos viejos sin batchId son cada uno su propio grupo. */
function groupRequests(requests: MaterialRequest[]): MaterialRequest[][] {
  const groups = new Map<string, MaterialRequest[]>();
  for (const request of requests) {
    const key = request.batchId ?? request.id;
    const group = groups.get(key);
    if (group) {
      group.push(request);
    } else {
      groups.set(key, [request]);
    }
  }
  return [...groups.values()];
}
const GENERAL_PROJECT_OPTION = "__general__";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function RequestMaterialsPage() {
  const { t } = useTranslation(["requestMaterials", "common"]);

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [lines, setLines] = useState<MaterialLine[]>(() => [emptyLine()]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(GENERAL_PROJECT_OPTION);
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const [myRequests, setMyRequests] = useState<MaterialRequest[] | null>(null);
  const [isLoadingRequests, setIsLoadingRequests] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function loadItems() {
    try {
      const response = await apiClient.get<{ items: InventoryItem[] }>("/inventory");
      setItems(response.data.items);
    } catch {
      // El picker queda vacio (siempre queda la opcion de texto libre); el
      // formulario sigue siendo usable igual.
    }
  }

  /** Proyectos donde el trabajador tiene alguna actividad asignada, deducidos
   * de GET /activities/mine (no hay un endpoint dedicado de "mis proyectos") —
   * mas la opcion "General" para solicitudes no atadas a un proyecto. */
  async function loadProjects() {
    try {
      const response = await apiClient.get<{ activities: Activity[] }>("/activities/mine");
      const seen = new Map<string, string>();
      for (const activity of response.data.activities) {
        if (activity.project) {
          seen.set(activity.project.id, activity.project.name);
        }
      }
      setProjects(Array.from(seen, ([id, name]) => ({ id, name })));
    } catch {
      // El selector queda solo con la opcion "General"; el formulario sigue usable.
    }
  }

  async function loadMyRequests() {
    setIsLoadingRequests(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ requests: MaterialRequest[] }>("/material-requests/mine");
      setMyRequests(response.data.requests);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoadingRequests(false);
    }
  }

  useEffect(() => {
    void loadItems();
    void loadProjects();
    void loadMyRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(false);
    setIsSubmitting(true);
    try {
      await apiClient.post("/material-requests/batch", {
        projectId: selectedProjectId === GENERAL_PROJECT_OPTION ? undefined : selectedProjectId,
        reason: reason || undefined,
        items: lines.map((line) => {
          const isFreeText = line.itemId === FREE_TEXT_OPTION || line.itemId === "";
          return {
            itemId: isFreeText ? undefined : line.itemId,
            itemNameFreeText: isFreeText ? line.freeText : undefined,
            quantity: Number(line.quantity),
          };
        }),
      });
      setLines([emptyLine()]);
      setSelectedProjectId(GENERAL_PROJECT_OPTION);
      setReason("");
      setSubmitSuccess(true);
      await loadMyRequests();
    } catch (error) {
      setSubmitError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  function updateLine(key: number, patch: Partial<MaterialLine>) {
    setLines((previous) => previous.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  return (
    <div className="request-materials-page">
      <PageHeader title={t("title", { ns: "requestMaterials" })} />

      <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
        <h2>{t("formTitle", { ns: "requestMaterials" })}</h2>
        <label>
          {t("projectLabel", { ns: "requestMaterials" })}
          <select value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
            <option value={GENERAL_PROJECT_OPTION}>{t("projectGeneralOption", { ns: "requestMaterials" })}</option>
          </select>
        </label>

        <h3 className="section-label">{t("materialsTitle", { ns: "requestMaterials" })}</h3>
        {lines.map((line, index) => {
          const isFreeTextMode = line.itemId === FREE_TEXT_OPTION || line.itemId === "";
          return (
            <fieldset key={line.key} className="material-line">
              <legend>{t("materialNumber", { ns: "requestMaterials", n: index + 1 })}</legend>
              <label>
                {t("itemLabel", { ns: "requestMaterials" })}
                <select value={line.itemId} onChange={(event) => updateLine(line.key, { itemId: event.target.value })}>
                  <option value={FREE_TEXT_OPTION}>{t("itemNotInCatalog", { ns: "requestMaterials" })}</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {isFreeTextMode && (
                <label>
                  {t("freeTextLabel", { ns: "requestMaterials" })}
                  <input
                    value={line.freeText}
                    onChange={(event) => updateLine(line.key, { freeText: event.target.value })}
                    required
                    minLength={1}
                  />
                </label>
              )}
              <label>
                {t("quantityLabel", { ns: "requestMaterials" })}
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={line.quantity}
                  onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                  required
                />
              </label>
              {lines.length > 1 && (
                <button
                  type="button"
                  className="danger-button"
                  onClick={() => setLines((previous) => previous.filter((other) => other.key !== line.key))}
                >
                  {t("removeMaterial", { ns: "requestMaterials" })}
                </button>
              )}
            </fieldset>
          );
        })}
        <button type="button" onClick={() => setLines((previous) => [...previous, emptyLine()])}>
          {t("addMaterial", { ns: "requestMaterials" })}
        </button>

        <label>
          {t("reasonOptionalLabel", { ns: "requestMaterials" })}
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>

        {submitError && (
          <p className="form-error" role="alert">
            {submitError}
          </p>
        )}
        {submitSuccess && <p className="card-description">{t("submitSuccess", { ns: "requestMaterials" })}</p>}

        <div className="form-actions">
          <button type="submit" disabled={isSubmitting}>
            {isSubmitting ? t("submitting", { ns: "requestMaterials" }) : t("submit", { ns: "requestMaterials" })}
          </button>
        </div>
      </form>

      <h2 className="section-label">{t("myRequestsTitle", { ns: "requestMaterials" })}</h2>

      {isLoadingRequests && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoadingRequests && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoadingRequests &&
        !loadError &&
        myRequests &&
        (myRequests.length === 0 ? (
          <p>{t("myRequestsEmpty", { ns: "requestMaterials" })}</p>
        ) : (
          <ul className="card-list">
            {groupRequests(myRequests).map((group) => {
              const first = group[0];
              const note = group.find((request) => request.resolutionNote)?.resolutionNote;
              return (
                <li key={first.batchId ?? first.id} className="card">
                  <div className="card-header">
                    <span className="card-title">
                      {first.project?.name ?? t("projectGeneralOption", { ns: "requestMaterials" })}
                    </span>
                    <span className="card-meta">{formatDate(first.createdAt)}</span>
                  </div>
                  <ul className="request-lines">
                    {group.map((request) => (
                      <li key={request.id}>
                        <span>
                          {request.quantity}
                          {request.item ? ` ${request.item.unit}` : ""} — {request.item?.name ?? request.itemNameFreeText}
                        </span>{" "}
                        <span className="status-badge">
                          {translateStatus(t, "common", "materialRequestStatus", request.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {first.reason && <p className="card-description">{first.reason}</p>}
                  {note && (
                    <p className="card-description">
                      {t("resolutionNoteLabel", { ns: "requestMaterials" })}: {note}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        ))}
    </div>
  );
}
