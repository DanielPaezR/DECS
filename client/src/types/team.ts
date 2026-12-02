export interface WorkerLocation {
  id: string;
  name: string;
  lastKnownLatitude: number | null;
  lastKnownLongitude: number | null;
  lastLocationAt: string | null;
}

/** Un punto del historial real de ubicaciones (ver LocationHistory en el
 * backend) — distinto de WorkerLocation, que es solo la ULTIMA ubicacion. */
export interface LocationHistoryPoint {
  id: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
  /** Que lo origino: ENTRADA/SALIDA/ALMUERZO_*, ACTIVIDAD, EVIDENCIA, MATERIAL, INVENTARIO; null = app abierta. */
  source?: string | null;
  label?: string | null;
}
