import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { MyActivityCard } from "../components/MyActivityCard";
import { PageHeader } from "../components/PageHeader";
import type { Activity } from "../types/activity";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isTimeTrackingRole } from "../types/auth";
import { formatEmergencyDateTime } from "../types/emergency";
import type { Emergency, EmergencyPriority } from "../types/emergency";
import { resolveMapsUrl } from "../utils/mapsUrl";

function priorityBadgeClassName(priority: string): string {
  return priority === "ALTA" || priority === "URGENTE" ? "status-badge status-badge--priority-high" : "status-badge";
}

// URGENTE primero, MEDIA al final — mismo orden que el usuario espera ver
// para decidir a que responder primero.
const PRIORITY_RANK: Record<EmergencyPriority, number> = { URGENTE: 0, ALTA: 1, MEDIA: 2 };

function isFullActivity(activity: Emergency["activity"]): activity is Activity {
  return !!activity && "assignments" in activity;
}

export function MyEmergenciesPage() {
  const { t } = useTranslation(["emergencies", "common"]);
  const { user } = useAuth();

  const [emergencies, setEmergencies] = useState<Emergency[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  async function loadEmergencies(silent = false) {
    if (!silent) {
      setIsLoading(true);
    }
    setErrorMessage(null);
    try {
      const response = await apiClient.get<{ emergencies: Emergency[] }>("/emergencies/mine");
      setEmergencies(response.data.emergencies);
    } catch (error) {
      setErrorMessage(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadEmergencies();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // La tarjeta de la actividad cambio (inicio, pausa, evidencia, termino):
  // se actualiza al instante y se recarga en silencio para traer el estado
  // nuevo de la emergencia.
  function handleActivityUpdated(updated: Activity) {
    setEmergencies((list) =>
      (list ?? []).map((emergency) =>
        emergency.activity?.id === updated.id
          ? { ...emergency, activity: { ...(emergency.activity as Activity), ...updated } }
          : emergency,
      ),
    );
    void loadEmergencies(true);
  }

  if (!user) {
    return null;
  }

  // Mismo criterio que "Horas" (isTimeTrackingRole): Administrador/Gerente
  // usan la vista de gestion (/emergencies), no esta.
  if (!isTimeTrackingRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  const sortedEmergencies = [...(emergencies ?? [])].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority],
  );

  // Pendientes arriba; las ya atendidas (resueltas) aparte, plegadas.
  const pendingEmergencies = sortedEmergencies.filter((emergency) => emergency.status !== "RESUELTA");
  const doneEmergencies = sortedEmergencies
    .filter((emergency) => emergency.status === "RESUELTA")
    .sort((x, y) => new Date(y.resolvedAt ?? y.createdAt).getTime() - new Date(x.resolvedAt ?? x.createdAt).getTime());

  const renderList = (list: Emergency[]) => (
    <ul className="card-list">
        {list.map((emergency) => {
          const directionsUrl = resolveMapsUrl(emergency.locationMapsUrl, null);
          return (
            <li key={emergency.id} className="card">
              <div className="card-header">
                <span className="card-title">{emergency.title}</span>
                <span className={priorityBadgeClassName(emergency.priority)}>
                  {translateStatus(t, "emergencies", "priority", emergency.priority)}
                </span>
              </div>
              <span className="card-meta">
                {translateStatus(t, "emergencies", "status", emergency.status)}
                {emergency.project && ` · ${emergency.project.name}`}
                {" · "}
                {t("reportedBy", { ns: "emergencies", name: emergency.reportedBy.name })}
              </span>
              {emergency.scheduledAt && (
                <span className="emergency-scheduled">
                  {t("scheduledAt", { ns: "emergencies", date: formatEmergencyDateTime(emergency.scheduledAt) })}
                </span>
              )}
              <p className="card-description">{emergency.description}</p>

              {emergency.status === "RESUELTA" && (
                <p className="card-description">
                  {t("resolvedLabel", { ns: "emergencies" })}
                  {emergency.resolutionNote ? `: ${emergency.resolutionNote}` : ""}
                </p>
              )}

              {emergency.status !== "RESUELTA" && isFullActivity(emergency.activity) && (
                <div className="emergency-activity">
                  <p className="card-meta">{t("mine.activityHint", { ns: "emergencies" })}</p>
                  <ul className="card-list">
                    <MyActivityCard activity={emergency.activity} onActivityUpdated={handleActivityUpdated} />
                  </ul>
                </div>
              )}

              {directionsUrl && (
                <div className="activity-actions">
                  <a
                    href={directionsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="activity-action-button activity-action-button--secondary"
                  >
                    <MapPin size={18} aria-hidden="true" />
                    <span>{t("mine.directionsButton", { ns: "emergencies" })}</span>
                  </a>
                </div>
              )}
            </li>
          );
        })}
      </ul>
  );

  return (
    <div className="my-emergencies-page">
      <PageHeader title={t("mine.title", { ns: "emergencies" })} />

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!isLoading &&
        !errorMessage &&
        emergencies &&
        (sortedEmergencies.length === 0 ? (
          <p>{t("mine.empty", { ns: "emergencies" })}</p>
        ) : (
          <>
            {pendingEmergencies.length > 0 && (
              <section className="emergency-section">
                <h2 className="section-label">
                  {t("sections.pending", { ns: "emergencies", count: pendingEmergencies.length })}
                </h2>
                {renderList(pendingEmergencies)}
              </section>
            )}
            {doneEmergencies.length > 0 && (
              <details className="project-detail-accordion emergency-section" open={pendingEmergencies.length === 0}>
                <summary>{t("sections.done", { ns: "emergencies", count: doneEmergencies.length })}</summary>
                {renderList(doneEmergencies)}
              </details>
            )}
          </>
        ))}
    </div>
  );
}
