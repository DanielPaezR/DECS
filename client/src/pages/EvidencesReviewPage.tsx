import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, Folder, FolderOpen } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { HistoryFilters } from "../components/HistoryFilters";
import { PageHeader } from "../components/PageHeader";
import { EvidenceReviewGroup } from "../components/EvidenceReviewGroup";
import { translateStatus } from "../i18n/statusLabel";
import { EVIDENCE_STATUSES } from "../types/evidence";
import type { EvidenceStatus, EvidenceWithActivity } from "../types/evidence";
import { arubaDayKey, EMPTY_HISTORY_FILTER, matchesHistory } from "../utils/historyFilter";
import type { HistoryFilterValue } from "../utils/historyFilter";

type StatusFilter = "ALL" | EvidenceStatus;

interface ActivityGroup {
  activity: EvidenceWithActivity["activity"];
  evidences: EvidenceWithActivity[];
}

interface ProjectGroup {
  project: { id: string; name: string };
  activityGroups: ActivityGroup[];
}

/** Agrupa la lista plana del backend primero por proyecto y despues por
 * actividad dentro de cada proyecto, preservando el orden de aparicion (el
 * backend ya ordena por createdAt desc, asi que el proyecto/actividad con la
 * evidencia mas reciente queda primero). */
function groupByProjectThenActivity(evidences: EvidenceWithActivity[]): ProjectGroup[] {
  const projectGroups = new Map<string, ProjectGroup>();

  for (const evidence of evidences) {
    const projectId = evidence.activity.project.id;
    let projectGroup = projectGroups.get(projectId);
    if (!projectGroup) {
      projectGroup = { project: evidence.activity.project, activityGroups: [] };
      projectGroups.set(projectId, projectGroup);
    }

    let activityGroup = projectGroup.activityGroups.find((group) => group.activity.id === evidence.activity.id);
    if (!activityGroup) {
      activityGroup = { activity: evidence.activity, evidences: [] };
      projectGroup.activityGroups.push(activityGroup);
    }
    activityGroup.evidences.push(evidence);
  }

  return Array.from(projectGroups.values());
}

export function EvidencesReviewPage() {
  const { t } = useTranslation(["evidences", "common"]);

  const [evidences, setEvidences] = useState<EvidenceWithActivity[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("PENDIENTE");
  const [filter, setFilter] = useState<HistoryFilterValue>(EMPTY_HISTORY_FILTER);
  // Carpeta abierta (en la URL, para que "atrás" del navegador vuelva a las carpetas).
  const [searchParams, setSearchParams] = useSearchParams();
  const projectParam = searchParams.get("project") ?? "";

  function openProject(projectId: string) {
    setSearchParams(projectId ? { project: projectId } : {});
  }

  // Al abrir una carpeta, baja hasta ella (queda debajo del calendario).
  const folderRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (projectParam && !isLoading) {
      folderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [projectParam, isLoading]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const response = await apiClient.get<{ evidences: EvidenceWithActivity[] }>("/evidences", {
          params: statusFilter === "ALL" ? undefined : { status: statusFilter },
        });
        if (!cancelled) {
          setEvidences(response.data.evidences);
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(translateApiError(t, error));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, t]);

  function handleReviewed(updated: EvidenceWithActivity) {
    setEvidences((current) => {
      if (!current) {
        return current;
      }
      // PATCH /evidences/:id/review no devuelve "activity" — se conserva la de
      // la tarjeta actual. Si el filtro activo ya no incluye el estado nuevo
      // (ej. filtrando por PENDIENTE y se acaba de aprobar), sale de la lista.
      if (statusFilter !== "ALL" && updated.status !== statusFilter) {
        return current.filter((evidence) => evidence.id !== updated.id);
      }
      return current.map((evidence) => (evidence.id === updated.id ? { ...evidence, ...updated } : evidence));
    });
  }

  // Buscador + mes/dia (dia en que se subio la evidencia).
  const shown = (evidences ?? []).filter((evidence) =>
    matchesHistory(filter, arubaDayKey(evidence.createdAt), [
      evidence.activity.project.name,
      evidence.activity.title,
      evidence.description,
      evidence.uploadedBy?.name,
    ]),
  );

  const projectGroups = groupByProjectThenActivity(shown);
  // Carpetas: una por proyecto, por nombre, con cuantas evidencias y pendientes.
  const folders = projectGroups
    .map((group) => {
      const all = group.activityGroups.flatMap((activityGroup) => activityGroup.evidences);
      return {
        id: group.project.id,
        name: group.project.name,
        total: all.length,
        pending: all.filter((evidence) => evidence.status === "PENDIENTE").length,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const openGroup = projectParam ? (projectGroups.find((group) => group.project.id === projectParam) ?? null) : null;
  const openName =
    openGroup?.project.name ??
    (evidences ?? []).find((evidence) => evidence.activity.project.id === projectParam)?.activity.project.name ??
    "";

  return (
    <div className="evidences-page">
      <PageHeader title={t("title", { ns: "evidences" })}>
        <label className="status-filter">
          {t("statusFilterLabel", { ns: "evidences" })}
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
            <option value="ALL">{t("statusFilterAll", { ns: "evidences" })}</option>
            {EVIDENCE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {translateStatus(t, "common", "evidenceStatus", status)}
              </option>
            ))}
          </select>
        </label>
      </PageHeader>

      <HistoryFilters
        value={filter}
        onChange={setFilter}
        placeholder={t("searchPlaceholder", { ns: "evidences" })}
        dates={(evidences ?? []).map((evidence) => arubaDayKey(evidence.createdAt))}
      />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!isLoading && !errorMessage && evidences && projectParam && (
        <section className="evidence-folder" ref={folderRef}>
          <div className="agenda-project-current">
            <button type="button" className="agenda-project-back" onClick={() => openProject("")}>
              <ChevronLeft size={18} aria-hidden="true" /> {t("folders.back", { ns: "evidences" })}
            </button>
            <strong className="agenda-project-current__name">
              <FolderOpen size={18} aria-hidden="true" /> {openName}
            </strong>
          </div>
          {openGroup ? (
            <ul className="card-list">
              {openGroup.activityGroups.map((group) => (
                <EvidenceReviewGroup
                  key={group.activity.id}
                  activity={group.activity}
                  evidences={group.evidences}
                  onReviewed={handleReviewed}
                  hideProject
                />
              ))}
            </ul>
          ) : (
            <p>{t("empty", { ns: "evidences" })}</p>
          )}
        </section>
      )}

      {!isLoading &&
        !errorMessage &&
        evidences &&
        !projectParam &&
        (folders.length === 0 ? (
          <p>{t("empty", { ns: "evidences" })}</p>
        ) : (
          <ul className="agenda-project-grid">
            {folders.map((folder) => (
              <li key={folder.id}>
                <button type="button" className="agenda-project-card" onClick={() => openProject(folder.id)}>
                  <Folder size={22} aria-hidden="true" className="agenda-project-card__icon" />
                  <span className="agenda-project-card__name">{folder.name}</span>
                  <span className="agenda-project-card__count">
                    {t("folders.count", { ns: "evidences", count: folder.total })}
                    {folder.pending > 0 && (
                      <>
                        {" · "}
                        <strong className="evidence-folder__pending">
                          {t("pendingCount", { ns: "evidences", count: folder.pending })}
                        </strong>
                      </>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
