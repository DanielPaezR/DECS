import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { InventoryItem } from "../types/inventory";
import type { TechnicianSummary } from "../types/stock";
import { MaterialPicker } from "./MaterialPicker";
import type { MaterialChoice } from "./MaterialPicker";

interface ToolLine {
  key: number;
  itemId: string;
  name: string;
}

interface DeliverToolPanelProps {
  /** Tecnico ya elegido (cuando se abre desde su carpeta). */
  presetUserId?: string;
  onDone: () => void;
  onCancel: () => void;
}

let nextKey = 1;

/** Entrega de herramientas a un tecnico: varias de una vez. Cada herramienta
 * del catalogo tiene su cantidad en el Deposito: se ofrecen las que tienen
 * unidades, cada entrega saca una y queda como asignacion a su nombre (se
 * devuelve desde su carpeta y la unidad vuelve al Deposito). */
export function DeliverToolPanel({ presetUserId, onDone, onCancel }: DeliverToolPanelProps) {
  const { t } = useTranslation(["stock", "common"]);

  const [technicians, setTechnicians] = useState<TechnicianSummary[]>([]);
  const [tools, setTools] = useState<InventoryItem[]>([]);
  const [userId, setUserId] = useState(presetUserId ?? "");
  const [lines, setLines] = useState<ToolLine[]>([]);
  const [draft, setDraft] = useState<MaterialChoice | null>(null);
  const [condition, setCondition] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  async function loadTools() {
    const itemsResponse = await apiClient.get<{ items: InventoryItem[] }>("/inventory", { params: { type: "HERRAMIENTA" } });
    setTools(itemsResponse.data.items.filter((item) => item.stockQuantity > 0));
  }

  useEffect(() => {
    apiClient
      .get<{ technicians: TechnicianSummary[] }>("/stock/views/technicians")
      .then((response) =>
        // Las herramientas se asignan solo a trabajadores de campo activos.
        setTechnicians(response.data.technicians.filter((tech) => tech.isActive)),
      )
      .catch(() => undefined);
    loadTools().catch(() => undefined);
  }, []);

  // Se ofrece mientras queden unidades sin agregar; junto al nombre, cuantas hay.
  const availableTools = tools
    .map((tool) => ({ tool, left: tool.stockQuantity - lines.filter((line) => line.itemId === tool.id).length }))
    .filter(({ left }) => left > 0)
    .map(({ tool, left }) => ({ ...tool, unit: t("toolsAvailable", { ns: "stock", count: left }) }));

  function addDraft() {
    if (!draft?.itemId) {
      return;
    }
    setLines((previous) => [...previous, { key: nextKey++, itemId: draft.itemId!, name: draft.name }]);
    setDraft(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(false);

    const all = [...lines];
    if (draft?.itemId) {
      all.push({ key: nextKey++, itemId: draft.itemId, name: draft.name });
    }
    if (all.length === 0) {
      setError(t("addAtLeastOneTool", { ns: "stock" }));
      return;
    }

    setIsSubmitting(true);
    const failed: ToolLine[] = [];
    let firstError: string | null = null;
    for (const line of all) {
      try {
        await apiClient.post("/tool-assignments", {
          itemId: line.itemId,
          userId,
          condition: condition || undefined,
        });
      } catch (submitError) {
        failed.push(line);
        firstError ??= `${line.name}: ${translateApiError(t, submitError)}`;
      }
    }
    setIsSubmitting(false);

    // Las que fallaron quedan en la lista para reintentar; las demas ya se entregaron.
    setLines(failed);
    setDraft(null);
    if (failed.length === 0) {
      setCondition("");
      setSuccess(true);
    } else {
      setError(firstError);
    }
    onDone();
    loadTools().catch(() => undefined);
  }

  return (
    <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{t("deliverToolTitle", { ns: "stock" })}</h2>

      <label>
        {t("technicianLabel", { ns: "stock" })}
        <select value={userId} onChange={(event) => setUserId(event.target.value)} required disabled={Boolean(presetUserId)}>
          <option value="">{t("technicianPlaceholder", { ns: "stock" })}</option>
          {technicians.map((technician) => (
            <option key={technician.id} value={technician.id}>
              {technician.name}
            </option>
          ))}
        </select>
      </label>

      <ul className="material-rows material-rows--tools">
        {lines.map((line) => (
          <li key={line.key} className="material-row">
            <span className="material-row__name">{line.name}</span>
            <button
              type="button"
              className="material-row__remove"
              onClick={() => setLines((previous) => previous.filter((other) => other.key !== line.key))}
              aria-label={t("removeMaterial", { ns: "stock" })}
            >
              ✕
            </button>
          </li>
        ))}
        <li className="material-row material-row--draft">
          <MaterialPicker
            items={availableTools}
            choice={draft}
            onChoose={setDraft}
            placeholder={t("searchTools", { ns: "stock" })}
            allowFreeText={false}
          />
          <button
            type="button"
            className="material-row__add"
            onClick={addDraft}
            disabled={!draft?.itemId}
            aria-label={t("addTool", { ns: "stock" })}
          >
            +
          </button>
        </li>
      </ul>
      <p className="form-hint">{t("deliverToolHint", { ns: "stock" })}</p>

      <label>
        {t("toolConditionLabel", { ns: "stock" })}
        <input value={condition} onChange={(event) => setCondition(event.target.value)} maxLength={300} />
      </label>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {success && <p className="card-description">{t("deliverToolSuccess", { ns: "stock" })}</p>}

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
