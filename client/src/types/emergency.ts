import type { Activity } from "./activity";
export const EMERGENCY_PRIORITIES = ["MEDIA", "ALTA", "URGENTE"] as const;
export type EmergencyPriority = (typeof EMERGENCY_PRIORITIES)[number];

export const EMERGENCY_STATUSES = ["REPORTADA", "ASIGNADA", "EN_PROGRESO", "RESUELTA"] as const;
export type EmergencyStatus = (typeof EMERGENCY_STATUSES)[number];

export interface EmergencyAssignment {
  id: string;
  emergencyId: string;
  userId: string;
  assignedAt: string;
  user: { id: string; name: string };
}

export interface Emergency {
  id: string;
  projectId: string | null;
  project: { id: string; name: string } | null;
  title: string;
  description: string;
  locationMapsUrl: string | null;
  priority: EmergencyPriority;
  status: EmergencyStatus;
  reportedById: string;
  reportedBy: { id: string; name: string };
  createdAt: string;
  /** Fecha y hora en que se va a atender (opcional). */
  scheduledAt: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  assignments: EmergencyAssignment[];
  /** Actividad del tecnico para esta emergencia (Iniciar, evidencias, terminar). */
  activity?: (Activity & { id: string }) | { id: string; status: string } | null;
}

/** "1 dic, 10:30 a. m." en la hora del celular. */
export function formatEmergencyDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** ISO -> valor para <input type="datetime-local"> (hora local). */
export function toDateTimeLocalValue(iso: string | null): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
