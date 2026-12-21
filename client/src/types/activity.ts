import type { MediaType } from "./media";
import type { ProjectWorkType } from "./project";

export const ACTIVITY_STATUSES = [
  "PENDIENTE",
  "EN_PROGRESO",
  "PAUSADA",
  "EN_REVISION",
  "RECHAZADA",
  "COMPLETADA",
  "CANCELADA",
  "OMITIDA",
] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export const ACTIVITY_CATEGORIES = [
  "COCINA",
  "SALA",
  "CUARTO_PRINCIPAL",
  "CUARTO_SECUNDARIO",
  "BANIO",
  "EXTERIOR",
  "GARAJE",
  "OTRO",
] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

export const ACTIVITY_PAUSE_REASONS = ["EMERGENCIA", "OTRA_ACTIVIDAD", "OTRO"] as const;
export type ActivityPauseReason = (typeof ACTIVITY_PAUSE_REASONS)[number];

/** Una pausa (Pausar -> Reanudar); resumedAt null = sigue pausada. */
export interface ActivityPause {
  id: string;
  /** Tecnico cuyo tiempo se pauso (cada uno pausa solo el suyo). */
  userId: string | null;
  pausedAt: string;
  resumedAt: string | null;
  reason: ActivityPauseReason;
  /** Se pauso sola porque el tecnico inicio otra actividad. */
  automatic: boolean;
}

export interface ActivityAssignment {
  id: string;
  activityId: string;
  userId: string;
  assignedAt: string;
  /** Cronometro propio del tecnico: cuando toco Iniciar y cuando se termino la actividad. */
  startedAt?: string | null;
  endedAt?: string | null;
  user: { id: string; name: string };
}

export interface Activity {
  id: string;
  title: string;
  description: string | null;
  status: ActivityStatus;
  scheduledDate: string | null;
  /** Cuando se toco Iniciar (EN_PROGRESO). */
  startedAt: string | null;
  /** Cuando se toco Terminar (COMPLETADA). */
  completedAt: string | null;
  skipReason: string | null;
  skippedAt: string | null;
  skippedById: string | null;
  skippedBy: { id: string; name: string } | null;
  /** Imagen de referencia opcional subida por ADMINISTRADOR/GERENTE/SUPERVISOR
   * (que hay que hacer) — distinta de las evidencias que sube el trabajador (que se hizo). */
  referenceImageUrl: string | null;
  referenceImagePublicId: string | null;
  /** null = actividad sembrada antes de la migracion de MediaType — tratar como IMAGEN. */
  referenceMediaType: MediaType | null;
  /** Zona de la casa — opcional, no toda actividad es de una zona especifica. */
  category: ActivityCategory | null;
  projectId: string;
  createdAt: string;
  updatedAt: string;
  assignments: ActivityAssignment[];
  pauses?: ActivityPause[];
  _count?: { evidences: number };
  /** Solo presente en GET /api/activities/mine. */
  project?: {
    id: string;
    name: string;
    address: string | null;
    mapsUrl: string | null;
    workType: ProjectWorkType | null;
  };
}

/** El tecnico ya termino (tiempo cerrado): por revisar, rechazada o realizada. */
export const FINISHED_ACTIVITY_STATUSES: readonly string[] = ["EN_REVISION", "RECHAZADA", "COMPLETADA"];

export function isFinishedActivityStatus(status: string): boolean {
  return FINISHED_ACTIVITY_STATUSES.includes(status);
}

/** Color del estado: atencion (pausada, omitida, por revisar) o rechazada. */
export function activityStatusBadgeClass(status: string): string {
  if (status === "RECHAZADA") {
    return "status-badge status-badge--danger";
  }
  return status === "OMITIDA" || status === "PAUSADA" || status === "EN_REVISION"
    ? "status-badge status-badge--warning"
    : "status-badge";
}
