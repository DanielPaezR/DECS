export interface AlertCounts {
  materialRequests: number;
  depositReturns: number;
  fuelRequests: number;
  toolIncidents: number;
  evidences: number;
  advances: number;
  vehicleIncidents: number;
  /** Lo que le enviaron (materiales, herramientas) y aun no acepta: va en "Mi vehículo". */
  toAccept: number;
}

export const EMPTY_ALERT_COUNTS: AlertCounts = {
  materialRequests: 0,
  depositReturns: 0,
  fuelRequests: 0,
  toolIncidents: 0,
  evidences: 0,
  advances: 0,
  vehicleIncidents: 0,
  toAccept: 0,
};

/** Evento para pedir que los punticos se actualicen ya (ej. al aceptar algo). */
export const ALERTS_REFRESH_EVENT = "decs:alerts-refresh";

export function requestAlertsRefresh() {
  window.dispatchEvent(new Event(ALERTS_REFRESH_EVENT));
}
