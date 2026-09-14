import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { ProjectPaymentsSection } from "../components/ProjectPaymentsSection";
import type { ProjectDetail } from "../types/project";

/**
 * Vista separada de los pagos de un proyecto (antes vivia mezclada dentro de
 * ProjectDetailPage, al final de la vista principal) -- mismo patron que
 * ProjectChatPage: su propia ruta (/projects/:id/payments), con un boton
 * dedicado en el header de acciones de ProjectDetailPage en vez de un bloque
 * mas dentro de la pantalla principal del proyecto.
 */
export function ProjectPaymentsPage() {
  const { t } = useTranslation(["payments", "projects", "common"]);
  const { projectId } = useParams<{ projectId: string }>();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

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
      void loadProject(projectId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (!projectId) {
    return null;
  }

  return (
    <div className="project-payments-page">
      <PageHeader
        back={{ to: `/projects/${projectId}`, label: t("title", { ns: "projects" }) }}
        content={
          project ? (
            <h1>
              {t("sectionTitle", { ns: "payments" })} — {project.name}
            </h1>
          ) : (
            <h1>{t("sectionTitle", { ns: "payments" })}</h1>
          )
        }
      />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!isLoading && !errorMessage && project && (
        <ProjectPaymentsSection
          projectId={projectId}
          hasClient={Boolean(project.clientId)}
          onClientLinked={async () => {
            await loadProject(projectId);
          }}
        />
      )}
    </div>
  );
}
