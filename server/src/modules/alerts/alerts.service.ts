import {
  EvidenceStatus,
  FuelRequestStatus,
  MaterialRequestStatus,
  MaterialTransferStatus,
  Role,
  AdvanceRequestStatus,
} from "@prisma/client";
import { prisma } from "../../config/prisma";
import { INVENTORY_ROLES } from "../../middleware/auth.middleware";

type AuthUser = { id: string; role: Role };

export interface AlertCounts {
  materialRequests: number;
  depositReturns: number;
  fuelRequests: number;
  toolIncidents: number;
  evidences: number;
  advances: number;
  vehicleIncidents: number;
}

const EVIDENCE_REVIEWERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];
const TOP_MANAGERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE];

/** Cuantas cosas pendientes de atender tiene cada rol (los "punticos" del
 * menu). Solo cuenta lo que ese rol puede resolver: el resto queda en 0. */
export async function getAlertCounts(user: AuthUser): Promise<AlertCounts> {
  const forInventory = INVENTORY_ROLES.includes(user.role);

  const [materialRequests, depositReturns, fuelRequests, toolIncidents, evidences, advances, vehicleIncidents] =
    await Promise.all([
    forInventory ? prisma.materialRequest.count({ where: { status: MaterialRequestStatus.PENDIENTE } }) : 0,
    forInventory
      ? prisma.materialTransfer.count({ where: { status: MaterialTransferStatus.PENDIENTE, toVehicleId: null } })
      : 0,
    forInventory ? prisma.fuelRequest.count({ where: { status: FuelRequestStatus.PENDIENTE } }) : 0,
    forInventory ? prisma.toolIncidentReport.count({ where: { resolvedAt: null } }) : 0,
    EVIDENCE_REVIEWERS.includes(user.role) ? prisma.evidence.count({ where: { status: EvidenceStatus.PENDIENTE } }) : 0,
    TOP_MANAGERS.includes(user.role)
      ? prisma.advanceRequest.count({ where: { status: AdvanceRequestStatus.PENDIENTE } })
      : 0,
    // Reportes de vehiculo: los atiende gestion, no Mercaderista.
    EVIDENCE_REVIEWERS.includes(user.role) ? prisma.vehicleIncidentReport.count({ where: { resolvedAt: null } }) : 0,
  ]);

  return { materialRequests, depositReturns, fuelRequests, toolIncidents, evidences, advances, vehicleIncidents };
}
