import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { ActivityReportRow } from "../components/ActivityReportRow";
import { FilterBar } from "../components/FilterBar";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isTopManagerRole } from "../types/auth";
import type { User } from "../types/auth";
import { ACTIVITY_STATUSES } from "../types/activity";
import type { ActivityStatus } from "../types/activity";
import type { ActivityReportItem } from "../types/activityReport";
import type { Project } from "../types/project";
import { downloadActivitiesReportExport } from "../utils/reportExport";

function toStartOfDayIso(dateStr: string): string {
  return `${dateStr}T00:00:00.000Z`;
}

function toEndOfDayIso(dateStr: string): string {
  return `${dateStr}T23:59:59.999Z`;
}

function reportsSubNavClassName({ isActive }: { isActive: boolean }) {
  return isActive ? "active" : undefined;
}

export function ActivitiesReportPage() {
  const { t } = useTranslation(["reports", "common"]);
  const { user } = useAuth();

  const [projects, setProjects] = useState<Project[] | null>(null);
  const [workers, setWorkers] = useState<User[] | null>(null);
  const [filtersError, setFiltersError] = useState<string | null>(null);

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [projectId, setProjectId] = useState("");
  const [workerId, setWorkerId] = useState("");
  const [status, setStatus] = useState<ActivityStatus | "">("");

  const [activities, setActivities] = useState<ActivityReportItem[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Mismos filtros para la carga en pantalla y el export — el export debe
  // traer exactamente lo que se ve filtrado en ese momento, no todo sin filtrar.
  function currentFilterParams() {
    return {
      from: from ? toStartOfDayIso(from) : undefined,
      to: to ? toEndOfDayIso(to) : undefined,
      projectId: projectId || undefined,
      workerId: workerId || undefined,
      status: status || undefined,
    };
  }

  async function handleExport() {
    setExportError(null);
    setIsExporting(true);
    try {
      const error = await downloadActivitiesReportExport(t, currentFilterParams());
      if (error) {
        setExportError(error);
      }
    } finally {
      setIsExporting(false);
    }
  }

  async function loadFilterOptions() {
    setFiltersError(null);
    try {
      const [projectsResponse, usersResponse] = await Promise.all([
        apiClient.get<{ projects: Project[] }>("/projects"),
        apiClient.get<{ users: User[] }>("/auth/users"),
      ]);
      setProjects(projectsResponse.data.projects);
      setWorkers(usersResponse.data.users.filter((candidate) => candidate.role === "TRABAJADOR_CAMPO" && candidate.isActive));
    } catch (error) {
      setFiltersError(translateApiError(t, error));
    }
  }

  async function loadReport() {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiClient.get<{ activities: ActivityReportItem[] }>("/reports/activities", {
        params: currentFilterParams(),
      });
      setActivities(response.data.activities);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadFilterOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, projectId, workerId, status]);

  if (!user) {
    return null;
  }

  if (!isTopManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  function handleClearFilters() {
    setFrom("");
    setTo("");
    setProjectId("");
    setWorkerId("");
    setStatus("");
  }

  return (
    <div className="activities-report-page">
      <PageHeader title={t("activitiesReport.title", { ns: "reports" })}>
        <button type="button" onClick={() => void handleExport()} disabled={isExporting}>
          {isExporting
            ? t("activitiesReport.exportingExcel", { ns: "reports" })
            : t("activitiesReport.exportExcelButton", { ns: "reports" })}
        </button>
      </PageHeader>

      {exportError && (
        <p className="form-error" role="alert">
          {exportError}
        </p>
      )}

      <nav className="report-subnav">
        <NavLink to="/reports/performance" className={reportsSubNavClassName}>
          {t("subnav.performance", { ns: "reports" })}
        </NavLink>
        <NavLink to="/reports/activities" className={reportsSubNavClassName}>
          {t("subnav.activities", { ns: "reports" })}
        </NavLink>
      </nav>

      {filtersError && (
        <p className="form-error" role="alert">
          {filtersError}
        </p>
      )}

      <FilterBar onClear={handleClearFilters}>
        <label>
          {t("filters.fromLabel", { ns: "reports" })}
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label>
          {t("filters.toLabel", { ns: "reports" })}
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <label>
          {t("filters.projectLabel", { ns: "reports" })}
          <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">{t("filters.allProjects", { ns: "reports" })}</option>
            {projects?.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("filters.workerLabel", { ns: "reports" })}
          <select value={workerId} onChange={(event) => setWorkerId(event.target.value)}>
            <option value="">{t("filters.allWorkers", { ns: "reports" })}</option>
            {workers?.map((worker) => (
              <option key={worker.id} value={worker.id}>
                {worker.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("filters.statusLabel", { ns: "reports" })}
          <select value={status} onChange={(event) => setStatus(event.target.value as ActivityStatus | "")}>
            <option value="">{t("filters.allStatuses", { ns: "reports" })}</option>
            {ACTIVITY_STATUSES.map((value) => (
              <option key={value} value={value}>
                {translateStatus(t, "common", "activityStatus", value)}
              </option>
            ))}
          </select>
        </label>
      </FilterBar>

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {!isLoading &&
        !loadError &&
        activities &&
        (activities.length === 0 ? (
          <p>{t("activitiesReport.empty", { ns: "reports" })}</p>
        ) : (
          <div className="report-table-wrapper">
            <table className="report-table">
              <thead>
                <tr>
                  <th>{t("activitiesReport.columns.title", { ns: "reports" })}</th>
                  <th>{t("activitiesReport.columns.project", { ns: "reports" })}</th>
                  <th>{t("activitiesReport.columns.worker", { ns: "reports" })}</th>
                  <th>{t("activitiesReport.columns.status", { ns: "reports" })}</th>
                  <th>{t("activitiesReport.columns.description", { ns: "reports" })}</th>
                  <th>{t("activitiesReport.columns.scheduledDate", { ns: "reports" })}</th>
                  <th aria-hidden="true"></th>
                </tr>
              </thead>
              <tbody>
                {activities.map((activity) => (
                  <ActivityReportRow key={activity.id} activity={activity} />
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}
