import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { sendOrQueue } from "../offline/outbox";
import { MaterialPicker } from "../components/MaterialPicker";
import type { MaterialChoice } from "../components/MaterialPicker";
import { PageHeader } from "../components/PageHeader";
import { translateStatus } from "../i18n/statusLabel";
import type { Activity } from "../types/activity";
import type { InventoryItem, MaterialRequest } from "../types/inventory";
import type { Project } from "../types/project";

interface MaterialLine extends MaterialChoice {
  key: number;
  quantity: string;
}

let nextLineKey = 1;

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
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

export function RequestMaterialsPage() {
  const { t } = useTranslation(["requestMaterials", "common"]);
  const { user } = useAuth();

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");

  // Materiales ya agregados + la fila de abajo (buscador + cantidad + "+").
  const [lines, setLines] = useState<MaterialLine[]>([]);
  const [draftChoice, setDraftChoice] = useState<MaterialChoice | null>(null);
  const [draftQuantity, setDraftQuantity] = useState("1");
  const [reason, setReason] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [savedOffline, setSavedOffline] = useState(false);

  const [myRequests, setMyRequests] = useState<MaterialRequest[] | null>(null);
  const [isLoadingRequests, setIsLoadingRequests] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function loadItems() {
    try {
      const response = await apiClient.get<{ items: InventoryItem[] }>("/inventory");
      setItems(response.data.items);
    } catch {
      // El buscador queda sin catalogo (siempre se puede escribir el nombre
      // a mano); el formulario sigue siendo usable igual.
    }
  }

  /** Proyectos que el usuario puede ver (un trabajador, solo donde tiene una
   * actividad asignada; los demas roles, todos), sin los ya cerrados. Si ese
   * endpoint no esta disponible para el rol, cae a deducirlos de las actividades. */
  async function loadProjects() {
    try {
      const response = await apiClient.get<{ projects: Project[] }>("/projects");
      setProjects(
        response.data.projects
          .filter((project) => project.status !== "COMPLETADO" && project.status !== "CANCELADO")
          .map(({ id, name }) => ({ id, name })),
      );
    } catch {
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
        // Sin proyectos no se puede enviar (es obligatorio); se muestra el aviso.
      }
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

  function addDraftLine() {
    if (!draftChoice) {
      return;
    }
    setLines((previous) => [...previous, { ...draftChoice, key: nextLineKey++, quantity: draftQuantity || "1" }]);
    setDraftChoice(null);
    setDraftQuantity("1");
  }

  function updateLineQuantity(key: number, quantity: string) {
    setLines((previous) => previous.map((line) => (line.key === key ? { ...line, quantity } : line)));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(false);
    setSavedOffline(false);

    // Si dejo un material elegido en la fila de abajo sin tocar "+", cuenta igual.
    const allLines: Array<MaterialChoice & { quantity: string }> = [...lines];
    if (draftChoice) {
      allLines.push({ ...draftChoice, quantity: draftQuantity || "1" });
    }
    if (allLines.length === 0) {
      setSubmitError(t("noMaterials", { ns: "requestMaterials" }));
      return;
    }

    setIsSubmitting(true);
    try {
      // El id del envio lo genera el celular: si no hay conexion se guarda y se
      // manda despues, y el servidor no lo duplica si el envio se repite.
      const batchId = crypto.randomUUID();
      const result = await sendOrQueue({
        id: batchId,
        userId: user!.id,
        kind: "materialRequest",
        label: t("offline.label.materialRequest", { ns: "common", count: allLines.length }),
        method: "post",
        url: "/material-requests/batch",
        json: {
          batchId,
          projectId: selectedProjectId,
          reason: reason || undefined,
          items: allLines.map((line) => ({
            itemId: line.itemId ?? undefined,
            itemNameFreeText: line.itemId ? undefined : line.name,
            quantity: Number(line.quantity),
          })),
        },
      });
      setLines([]);
      setDraftChoice(null);
      setDraftQuantity("1");
      setSelectedProjectId("");
      setReason("");
      if (result.queued) {
        setSavedOffline(true);
      } else {
        setSubmitSuccess(true);
        await loadMyRequests();
      }
    } catch (error) {
      setSubmitError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="request-materials-page">
      <PageHeader title={t("title", { ns: "requestMaterials" })} />

      <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
        <h2>{t("formTitle", { ns: "requestMaterials" })}</h2>

        <label>
          {t("projectLabel", { ns: "requestMaterials" })}
          <select value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)} required>
            <option value="">{t("projectPlaceholder", { ns: "requestMaterials" })}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        {projects.length === 0 && <p className="form-hint">{t("noProjects", { ns: "requestMaterials" })}</p>}
        <label>
          {t("destinationLabel", { ns: "requestMaterials" })}
          <input value={t("destinationPersonal", { ns: "requestMaterials" })} readOnly disabled />
        </label>
        <p className="form-hint">{t("destinationHint", { ns: "requestMaterials" })}</p>

        <h3 className="section-label">{t("materialsTitle", { ns: "requestMaterials" })}</h3>

        <ul className="material-rows">
          {lines.map((line) => (
            <li key={line.key} className="material-row">
              <span className="material-row__name">{line.name}</span>
              <input
                type="number"
                min="1"
                step="1"
                className="material-row__qty"
                value={line.quantity}
                onChange={(event) => updateLineQuantity(line.key, event.target.value)}
                aria-label={t("quantityLabel", { ns: "requestMaterials" })}
                required
              />
              <span className="material-row__unit">{line.unit}</span>
              <button
                type="button"
                className="material-row__remove"
                onClick={() => setLines((previous) => previous.filter((other) => other.key !== line.key))}
                aria-label={t("removeMaterial", { ns: "requestMaterials" })}
              >
                ✕
              </button>
            </li>
          ))}

          <li className="material-row material-row--draft">
            <MaterialPicker
              items={items}
              choice={draftChoice}
              onChoose={setDraftChoice}
              placeholder={t("searchMaterial", { ns: "requestMaterials" })}
            />
            <input
              type="number"
              min="1"
              step="1"
              className="material-row__qty"
              value={draftQuantity}
              onChange={(event) => setDraftQuantity(event.target.value)}
              aria-label={t("quantityLabel", { ns: "requestMaterials" })}
              disabled={!draftChoice}
            />
            <span className="material-row__unit">{draftChoice?.unit}</span>
            <button
              type="button"
              className="material-row__add"
              onClick={addDraftLine}
              disabled={!draftChoice}
              aria-label={t("addMaterial", { ns: "requestMaterials" })}
            >
              +
            </button>
          </li>
        </ul>
        <p className="form-hint">{t("addHint", { ns: "requestMaterials" })}</p>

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
        {savedOffline && <p className="card-description">{t("offline.savedOffline", { ns: "common" })}</p>}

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
