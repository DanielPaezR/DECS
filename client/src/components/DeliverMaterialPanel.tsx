import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { InventoryItem } from "../types/inventory";
import type { TechnicianSummary } from "../types/stock";
import { MaterialLinesEditor } from "./MaterialLinesEditor";
import { useMaterialLines } from "./materialLines";

interface DeliverMaterialPanelProps {
  /** Tecnico ya elegido (cuando se abre desde su carpeta). */
  presetUserId?: string;
  onDone: () => void;
  onCancel: () => void;
}

/** Entrega de material del Deposito a un tecnico: varios materiales de una
 * vez. Baja el Deposito y queda a nombre del tecnico (con registro). */
export function DeliverMaterialPanel({ presetUserId, onDone, onCancel }: DeliverMaterialPanelProps) {
  const { t } = useTranslation(["stock", "common"]);

  const [technicians, setTechnicians] = useState<TechnicianSummary[]>([]);
  const [materials, setMaterials] = useState<InventoryItem[]>([]);
  const [userId, setUserId] = useState(presetUserId ?? "");
  const materialLines = useMaterialLines();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [projectId, setProjectId] = useState("");
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [successMessageKey, setSuccessMessageKey] = useState("deliverSuccess");

  useEffect(() => {
    apiClient
      .get<{ technicians: TechnicianSummary[] }>("/stock/views/technicians")
      .then((response) => setTechnicians(response.data.technicians))
      .catch(() => undefined);
    apiClient
      .get<{ items: InventoryItem[] }>("/inventory", { params: { type: "MATERIAL" } })
      .then((response) => setMaterials(response.data.items.filter((item) => item.stockQuantity > 0)))
      .catch(() => undefined);
    // Esta vista de proyectos si esta abierta a quien maneja el inventario (la lista general no).
    apiClient
      .get<{ projects: { id: string; name: string; status: string }[] }>("/stock/views/projects")
      .then((response) =>
        setProjects(response.data.projects.filter((project) => project.status !== "COMPLETADO" && project.status !== "CANCELADO")),
      )
      .catch(() => undefined);
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(false);

    const all = materialLines.collect();
    if (all.length === 0) {
      setError(t("addAtLeastOne", { ns: "stock" }));
      return;
    }

    setIsSubmitting(true);
    try {
      await apiClient.post("/stock/deliveries", {
        toUserId: userId || undefined,
        projectId: projectId || undefined,
        note: note || undefined,
        items: all.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) })),
      });
      materialLines.reset();
      setNote("");
      setProjectId("");
      setSuccess(true);
      setSuccessMessageKey(projectId && !userId ? "deliverSuccessProject" : "deliverSuccess");
      // Refresca el stock del Deposito en la pantalla de atras y recarga la lista local.
      onDone();
      const response = await apiClient.get<{ items: InventoryItem[] }>("/inventory", { params: { type: "MATERIAL" } });
      setMaterials(response.data.items.filter((item) => item.stockQuantity > 0));
    } catch (submitError) {
      setError(translateApiError(t, submitError));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{t("deliverTitle", { ns: "stock" })}</h2>

      <label>
        {t("technicianLabel", { ns: "stock" })}
        <select value={userId} onChange={(event) => setUserId(event.target.value)} required={!projectId} disabled={Boolean(presetUserId)}>
          <option value="">
            {projectId ? t("technicianOptionalPlaceholder", { ns: "stock" }) : t("technicianPlaceholder", { ns: "stock" })}
          </option>
          {technicians.map((technician) => (
            <option key={technician.id} value={technician.id}>
              {technician.name}
            </option>
          ))}
        </select>
      </label>

      <label>
        {t("deliverProjectLabel", { ns: "stock" })}
        <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">{t("deliverProjectNone", { ns: "stock" })}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
      <p className="form-hint">
        {projectId
          ? t(userId ? "deliverProjectHintBoth" : "deliverProjectHintOnly", { ns: "stock" })
          : t("deliverProjectHint", { ns: "stock" })}
      </p>

      <MaterialLinesEditor state={materialLines} items={materials} placeholder={t("searchDeposit", { ns: "stock" })} />

      <label>
        {t("noteLabel", { ns: "stock" })}
        <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
      </label>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {success && <p className="card-description">{t(successMessageKey, { ns: "stock" })}</p>}

      <div className="form-actions">
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t("delivering", { ns: "stock" }) : t("deliverSubmit", { ns: "stock" })}
        </button>
        <button type="button" onClick={onCancel}>
          {t("actions.close", { ns: "common" })}
        </button>
      </div>
    </form>
  );
}
