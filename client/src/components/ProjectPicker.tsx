import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { Project } from "../types/project";

interface ProjectPickerProps {
  value: string | null;
  onChange: (projectId: string | null, project: Project | null) => void;
}

/** Combobox con busqueda para elegir un Project existente — mismo patron
 * "self-contained" que ClientPicker (carga su propia lista, filtra en
 * memoria en vez de pegarle al backend por cada tecla), sin la opcion de
 * "crear nuevo" (los proyectos no se crean desde este formulario). Usado en
 * InvoicesQueuePage para elegir a que proyecto sube una factura. */
export function ProjectPicker({ value, onChange }: ProjectPickerProps) {
  const { t } = useTranslation(["projects", "common"]);

  const [projects, setProjects] = useState<Project[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [inputValue, setInputValue] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadProjects() {
      setIsLoading(true);
      setLoadError(null);
      try {
        const response = await apiClient.get<{ projects: Project[] }>("/projects");
        if (!cancelled) {
          setProjects(response.data.projects);
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(translateApiError(t, error));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }
    void loadProjects();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sincroniza el texto mostrado con el projectId seleccionado (prop value)
  // — reactivo a la fuente de verdad, mismo motivo que ClientPicker.
  useEffect(() => {
    const match = projects?.find((project) => project.id === value) ?? null;
    setInputValue(match?.name ?? "");
  }, [value, projects]);

  function handleSelect(project: Project) {
    setIsOpen(false);
    onChange(project.id, project);
  }

  function handleClear() {
    setIsOpen(false);
    onChange(null, null);
  }

  // Sin distinguir mayusculas ni tildes ("pavia" encuentra "Pavía").
  const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const selectedName = projects?.find((project) => project.id === value)?.name ?? "";
  // Con un proyecto ya elegido, al abrir se ve la lista completa (no solo el elegido).
  const query = inputValue === selectedName ? "" : normalize(inputValue.trim());
  const filteredProjects = projects?.filter((project) => query === "" || normalize(project.name).includes(query)) ?? [];

  return (
    <div className="client-picker">
      <input
        type="text"
        value={inputValue}
        onChange={(event) => {
          setInputValue(event.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        placeholder={t("pickerPlaceholder", { ns: "projects" })}
        autoComplete="off"
        role="combobox"
        aria-expanded={isOpen}
      />

      {isLoading && <p className="client-picker-hint">{t("loading", { ns: "common" })}</p>}
      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {isOpen && !isLoading && !loadError && (
        <ul className="client-picker-dropdown" role="listbox">
          {value && (
            <li>
              <button
                type="button"
                className="client-picker-clear"
                onMouseDown={(event) => event.preventDefault()}
                onClick={handleClear}
              >
                {t("pickerClear", { ns: "projects" })}
              </button>
            </li>
          )}
          {filteredProjects.length === 0 ? (
            <li className="client-picker-empty">{t("pickerEmpty", { ns: "projects" })}</li>
          ) : (
            filteredProjects.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  className="client-picker-option"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleSelect(project)}
                >
                  <span>{project.name}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
