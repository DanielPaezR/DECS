export interface AlertCounts {
  materialRequests: number;
  depositReturns: number;
  fuelRequests: number;
  toolIncidents: number;
  evidences: number;
  advances: number;
  vehicleIncidents: number;
}

export const EMPTY_ALERT_COUNTS: AlertCounts = {
  materialRequests: 0,
  depositReturns: 0,
  fuelRequests: 0,
  toolIncidents: 0,
  evidences: 0,
  advances: 0,
  vehicleIncidents: 0,
};
