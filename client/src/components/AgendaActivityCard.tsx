import { activityStatusBadgeClass } from "../types/activity";
import { useTranslation } from "react-i18next";
import { ActivityHelpPanel } from "./ActivityHelpPanel";
import { ActivityTimeLine } from "./ActivityTimeLine";
import { Link } from "react-router-dom";
import { translateStatus } from "../i18n/statusLabel";
import type { Activity } from "../types/activity";
import { shortPersonName } from "../utils/personName";

function activityStatusBadgeClassName(status: Activity["status"]): string {
  return activityStatusBadgeClass(status);
}

interface AgendaActivityCardProps {
  activity: Activity;
  /** Administrador/Gerente subieron evidencia o material: recargar. */
  onChanged?: () => void | Promise<void>;
}

/**
 * Version de solo lectura de una actividad dentro del panel de dia de
 * AgendaPage, para Administrador/Gerente/Supervisor — a diferencia de
 * MyActivityCard (que usa el propio Trabajador de Campo asignado, con
 * acciones de cambiar estado/subir evidencia), esta solo resume el estado
 * y linkea al proyecto para gestionarla desde ahi. No se reconstruyen las
 * acciones: siguen viviendo exclusivamente en ProjectDetailPage.
 */
export function AgendaActivityCard({ activity, onChanged }: AgendaActivityCardProps) {
  const { t } = useTranslation(["activities", "common"]);

  return (
    <li className="card">
      <div className="card-header">
        <span className="card-title">{activity.title}</span>
        <span className="card-header-badges">
          <span className={activityStatusBadgeClassName(activity.status)}>
            {translateStatus(t, "common", "activityStatus", activity.status)}
          </span>
          {activity.category && (
            <span className="status-badge status-badge--muted">
              {translateStatus(t, "activities", "category", activity.category)}
            </span>
          )}
        </span>
      </div>

      {activity.description && <p className="card-description">{activity.description}</p>}

      <span className="card-meta">
        {activity.assignments.length === 0
          ? t("unassigned", { ns: "activities" })
          : `${t("assignedTo", { ns: "activities" })}: ${activity.assignments.map((assignment) => shortPersonName(assignment.user.name)).join(", ")}`}
      </span>

      <ActivityTimeLine activity={activity} />

      <ActivityHelpPanel activity={activity} onChanged={() => onChanged?.()} />

      <Link to={`/projects/${activity.projectId}`} className="button-link">
        {t("agendaViewInProjectButton", { ns: "activities" })}
      </Link>
    </li>
  );
}
