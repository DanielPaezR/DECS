import { useState } from "react";
import { Camera, Images } from "lucide-react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { translateStatus } from "../i18n/statusLabel";
import { TOOL_INCIDENT_TYPES } from "../types/inventory";
import type { ToolIncidentType } from "../types/inventory";
import { ConfirmDialog } from "./ConfirmDialog";
import { MediaFilePreview } from "./MediaFilePreview";

export interface ReportableTool {
  /** id de la ToolAssignment (la herramienta en manos de alguien). */
  id: string;
  name: string;
  /** Quien la tiene (texto para el selector). */
  holder?: string;
}

interface ToolIncidentReportDialogProps {
  /** Herramienta ya elegida (desde los tres puntos). */
  tool?: ReportableTool;
  /** Sin herramienta elegida: lista para escoger (todas las de la empresa). */
  tools?: ReportableTool[];
  defaultType?: ToolIncidentType;
  onDone: () => void;
  onCancel: () => void;
}

/** Reportar una herramienta dañada o perdida (o faltante en la revision de la
 * Van). Lo usa gestion de inventario desde la carpeta del tecnico y desde
 * "Reportes de daño o pérdida"; queda en ese listado para resolverlo. */
export function ToolIncidentReportDialog({
  tool,
  tools,
  defaultType = "PERDIDA",
  onDone,
  onCancel,
}: ToolIncidentReportDialogProps) {
  const { t } = useTranslation([
    "toolIncidents",
    "myTools",
    "myVehicle",
    "common",
  ]);
  const [toolId, setToolId] = useState(tool?.id ?? "");
  const [type, setType] = useState<ToolIncidentType>(defaultType);
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sortedTools = [...(tools ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  async function handleSubmit() {
    setError(null);
    if (!toolId) {
      setError(t("toolRequired", { ns: "toolIncidents" }));
      return;
    }
    if (!description.trim()) {
      setError(t("descriptionRequired", { ns: "toolIncidents" }));
      return;
    }
    if (type === "DANIO" && !photo) {
      setError(t("van.photoRequired", { ns: "myVehicle" }));
      return;
    }
    const formData = new FormData();
    formData.append("toolAssignmentId", toolId);
    formData.append("type", type);
    formData.append("description", description.trim());
    if (photo) {
      formData.append("photo", photo);
    }
    setIsSaving(true);
    try {
      await apiClient.post("/tool-incident-reports", formData);
      onDone();
    } catch (submitError) {
      setError(translateApiError(t, submitError));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <ConfirmDialog
      title={
        tool
          ? t("reportTitleFor", { ns: "toolIncidents", name: tool.name })
          : t("newReport", { ns: "toolIncidents" })
      }
      message={
        tool?.holder
          ? t("reportHolder", { ns: "toolIncidents", name: tool.holder })
          : t("reportHint", { ns: "toolIncidents" })
      }
      confirmLabel={t("reportSubmit", { ns: "toolIncidents" })}
      isConfirming={isSaving}
      error={error}
      onConfirm={() => void handleSubmit()}
      onCancel={onCancel}
    >
      <div className="tool-report-fields">
        {!tool && (
          <label>
            {t("toolLabel", { ns: "toolIncidents" })}
            <select
              value={toolId}
              onChange={(event) => setToolId(event.target.value)}
            >
              <option value="">
                {t("toolPlaceholder", { ns: "toolIncidents" })}
              </option>
              {sortedTools.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.holder
                    ? `${candidate.name} — ${candidate.holder}`
                    : candidate.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("incidentTypeLabel", { ns: "myTools" })}
          <select
            value={type}
            onChange={(event) =>
              setType(event.target.value as ToolIncidentType)
            }
          >
            {TOOL_INCIDENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {translateStatus(t, "toolIncidents", "incidentType", value)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("descriptionLabel", { ns: "myTools" })}
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={300}
            placeholder={
              type === "PERDIDA"
                ? t("descriptionPlaceholderLost", { ns: "toolIncidents" })
                : undefined
            }
          />
        </label>
        <div className="evidence-source">
          <span className="evidence-source__label">
            {type === "DANIO"
              ? t("van.photoLabelRequired", { ns: "myVehicle" })
              : t("van.photoLabelOptional", { ns: "myVehicle" })}
          </span>
          <div className="evidence-source__buttons">
            <label className="button-like">
              <Camera size={18} aria-hidden="true" />
              {photo
                ? t("van.photoRetake", { ns: "myVehicle" })
                : t("van.photoTake", { ns: "myVehicle" })}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(event) => {
                  setPhoto(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
            </label>
            <label className="button-like">
              <Images size={18} aria-hidden="true" />
              {t("photoGallery", { ns: "toolIncidents" })}
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                  setPhoto(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
            </label>
          </div>
          {photo && <MediaFilePreview file={photo} />}
        </div>
      </div>
    </ConfirmDialog>
  );
}
