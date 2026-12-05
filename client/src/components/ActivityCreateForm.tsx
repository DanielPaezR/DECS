import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { translateStatus } from "../i18n/statusLabel";
import type { User } from "../types/auth";
import { sortAssignable } from "../utils/assignable";
import { ACTIVITY_CATEGORIES } from "../types/activity";
import type { ActivityCategory } from "../types/activity";
import type { Project } from "../types/project";
import { MediaFilePreview } from "./MediaFilePreview";

interface ActivityCreateFormProps {
  /** Si se pasa, el proyecto queda fijo (contexto de ProjectDetailPage) y no
   * se muestra selector. Si se omite (contexto de Agenda), se carga la
   * lista de proyectos y el selector es obligatorio. */
  projectId?: string;
  /** Prefill editable para scheduledDate (ver toLocalInputValue en
   * AgendaPage) — el dia ya seleccionado en el calendario al abrir desde ahi. */
  initialScheduledDate?: string;
  onCreated: () => void | Promise<void>;
  onCancel: () => void;
  /** Default "inline-form" (uso dentro de la pagina, ver ProjectDetailPage).
   * AgendaPage lo abre en un modal y necesita agregar esas clases al MISMO
   * <form>, no anidar otra tarjeta adentro de .modal-panel. */
  className?: string;
}

/**
 * Formulario de creacion de actividad, compartido entre ProjectDetailPage y
 * AgendaPage (antes vivia solo en ProjectDetailPage) — mismo POST
 * /projects/:projectId/activities para ambos. assignedUserIds ya estaba
 * soportado por el backend (createActivitySchema) pero ningun formulario lo
 * exponia todavia; se agrega aca para los dos contextos.
 */
export function ActivityCreateForm({
  projectId,
  initialScheduledDate,
  onCreated,
  onCancel,
  className = "inline-form",
}: ActivityCreateFormProps) {
  const { t } = useTranslation(["activities", "common"]);

  const [projects, setProjects] = useState<Project[] | null>(projectId ? [] : null);
  const [selectedProjectId, setSelectedProjectId] = useState(projectId ?? "");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [scheduledDate, setScheduledDate] = useState(initialScheduledDate ?? "");
  const [category, setCategory] = useState<ActivityCategory | "">("");
  const [referenceImage, setReferenceImage] = useState<File | null>(null);

  const [workers, setWorkers] = useState<User[] | null>(null);
  const [assignedUserIds, setAssignedUserIds] = useState<Set<string>>(new Set());

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (projectId) {
      return;
    }
    let cancelled = false;
    apiClient
      .get<{ projects: Project[] }>("/projects")
      .then((response) => {
        if (!cancelled) {
          setProjects(response.data.projects);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjects([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get<{ users: User[] }>("/auth/users")
      .then((response) => {
        if (!cancelled) {
          setWorkers(sortAssignable(response.data.users));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWorkers([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function toggleAssignee(userId: string) {
    setAssignedUserIds((current) => {
      const next = new Set(current);
      if (next.has(userId)) {
        next.delete(userId);
      } else {
        next.add(userId);
      }
      return next;
    });
  }

  function handleReferenceImageChange(event: ChangeEvent<HTMLInputElement>) {
    setReferenceImage(event.target.files?.[0] ?? null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProjectId) {
      return;
    }
    setFormError(null);
    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("title", title);
      if (description) {
        formData.append("description", description);
      }
      if (scheduledDate) {
        formData.append("scheduledDate", new Date(scheduledDate).toISOString());
      }
      if (category) {
        formData.append("category", category);
      }
      if (referenceImage) {
        formData.append("referenceImage", referenceImage);
      }
      for (const userId of assignedUserIds) {
        formData.append("assignedUserIds", userId);
      }
      await apiClient.post(`/projects/${selectedProjectId}/activities`, formData);
      await onCreated();
    } catch (error) {
      setFormError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form
      className={className}
      onSubmit={(event) => void handleSubmit(event)}
      // Detiene la propagacion siempre: en AgendaPage este form vive dentro
      // de un .modal-overlay que cierra al hacer click afuera — sin esto,
      // cualquier click adentro (ej. el fondo del form) burbujea y lo cierra.
      // En ProjectDetailPage (sin overlay ancestro) es un no-op inofensivo.
      onClick={(event) => event.stopPropagation()}
    >
      <h2>{t("createFormTitle", { ns: "activities" })}</h2>

      {!projectId && (
        <label>
          {t("projectLabel", { ns: "activities" })}
          <select value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)} required>
            <option value="">{t("projectPlaceholder", { ns: "activities" })}</option>
            {(projects ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t("titleLabel", { ns: "activities" })}
        <input value={title} onChange={(event) => setTitle(event.target.value)} required minLength={2} />
      </label>
      <label>
        {t("descriptionLabel", { ns: "activities" })}
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} />
      </label>
      <label>
        {t("scheduledDateLabel", { ns: "activities" })}
        <input
          type="datetime-local"
          value={scheduledDate}
          onChange={(event) => setScheduledDate(event.target.value)}
        />
      </label>
      <label>
        {t("categoryLabel", { ns: "activities" })}
        <select value={category} onChange={(event) => setCategory(event.target.value as ActivityCategory | "")}>
          <option value="">{t("categoryNone", { ns: "activities" })}</option>
          {ACTIVITY_CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {translateStatus(t, "activities", "category", value)}
            </option>
          ))}
        </select>
      </label>
      <div className="agenda-participants-field">
        <span className="agenda-participants-field-label">{t("assigneesLabel", { ns: "activities" })}</span>
        {workers && workers.length === 0 ? (
          <p className="agenda-participants-empty">{t("assign.noWorkers", { ns: "activities" })}</p>
        ) : (
          <ul className="assign-workers-list">
            {(workers ?? []).map((worker) => (
              <li key={worker.id}>
                <label className="assign-workers-option">
                  <input
                    type="checkbox"
                    checked={assignedUserIds.has(worker.id)}
                    onChange={() => toggleAssignee(worker.id)}
                  />
                  <span className="assign-workers-option__name">{worker.name}</span>
                  {worker.role !== "TRABAJADOR_CAMPO" && (
                    <span className="assign-workers-option__role">{t(`roles.${worker.role}`, { ns: "common" })}</span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      <label>
        {t("referenceImageLabel", { ns: "activities" })}
        <input type="file" accept="image/*,video/*" onChange={handleReferenceImageChange} />
      </label>
      {referenceImage && <MediaFilePreview file={referenceImage} />}
      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t("submitting", { ns: "activities" }) : t("submit", { ns: "activities" })}
        </button>
        <button type="button" onClick={onCancel}>
          {t("actions.cancel", { ns: "common" })}
        </button>
      </div>
    </form>
  );
}
