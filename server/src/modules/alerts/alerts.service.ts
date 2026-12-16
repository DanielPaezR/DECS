import {
  EvidenceStatus,
  FuelRequestStatus,
  MaterialRequestStatus,
  MaterialTransferStatus,
  Role,
  AdvanceRequestStatus,
  ToolTransferStatus,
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
  /** Lo que le enviaron a este usuario (o a su vehiculo) y aun no acepta. */
  toAccept: number;
}

const EVIDENCE_REVIEWERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];
const TOP_MANAGERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE];

/** Cuantas cosas pendientes de atender tiene cada rol (los "punticos" del
 * menu). Solo cuenta lo que ese rol puede resolver: el resto queda en 0. */
export async function getAlertCounts(user: AuthUser): Promise<AlertCounts> {
  const forInventory = INVENTORY_ROLES.includes(user.role);

  const [materialRequests, depositReturns, fuelRequests, toolIncidents, evidences, advances, vehicleIncidents, toAccept] =
    await Promise.all([
    forInventory ? prisma.materialRequest.count({ where: { status: MaterialRequestStatus.PENDIENTE } }) : 0,
    forInventory
      ? Promise.all([
          prisma.materialTransfer.count({ where: { status: MaterialTransferStatus.PENDIENTE, toVehicleId: null } }),
          prisma.userMaterialTransfer.count({ where: { status: MaterialTransferStatus.PENDIENTE, toUserId: null } }),
          prisma.toolTransferRequest.count({
            where: { status: ToolTransferStatus.PENDIENTE, toUserId: null, toVehicleId: null },
          }),
        ]).then((parts) => parts.reduce((sum, value) => sum + value, 0))
      : 0,
    forInventory ? prisma.fuelRequest.count({ where: { status: FuelRequestStatus.PENDIENTE } }) : 0,
    forInventory ? prisma.toolIncidentReport.count({ where: { resolvedAt: null } }) : 0,
    EVIDENCE_REVIEWERS.includes(user.role) ? prisma.evidence.count({ where: { status: EvidenceStatus.PENDIENTE } }) : 0,
    TOP_MANAGERS.includes(user.role)
      ? prisma.advanceRequest.count({ where: { status: AdvanceRequestStatus.PENDIENTE } })
      : 0,
    // Reportes de vehiculo: los atiende gestion, no Mercaderista.
    EVIDENCE_REVIEWERS.includes(user.role) ? prisma.vehicleIncidentReport.count({ where: { resolvedAt: null } }) : 0,
    countPendingToAccept(user.id),
  ]);

  return { materialRequests, depositReturns, fuelRequests, toolIncidents, evidences, advances, vehicleIncidents, toAccept };
}

/** Lo mismo que muestra "Por aceptar" en Mi vehiculo: envios de materiales
 * del Deposito (por envio, no por linea), herramientas asignadas,
 * materiales que otro le pasa, herramientas que le transfieren a el o a su
 * vehiculo y materiales que le mandan a la Ban que tiene a cargo. Cuenta para
 * todos los roles: cualquiera puede recibir. */
async function countPendingToAccept(userId: string): Promise<number> {
  const [deliveryBatches, toolAssignments, materialTransfers, toolTransfers, vehicleTransfers] = await Promise.all([
    prisma.materialDelivery.groupBy({
      by: ["batchId"],
      where: { toUserId: userId, status: MaterialTransferStatus.PENDIENTE },
    }),
    prisma.toolAssignment.count({
      where: { pendingAcceptance: true, returnedAt: null, OR: [{ userId }, { vehicle: { assignedToId: userId } }] },
    }),
    prisma.userMaterialTransfer.count({ where: { status: MaterialTransferStatus.PENDIENTE, toUserId: userId } }),
    prisma.toolTransferRequest.count({
      where: { status: ToolTransferStatus.PENDIENTE, OR: [{ toUserId: userId }, { toVehicle: { assignedToId: userId } }] },
    }),
    prisma.materialTransfer.count({
      where: { status: MaterialTransferStatus.PENDIENTE, toVehicle: { assignedToId: userId } },
    }),
  ]);
  return deliveryBatches.length + toolAssignments + materialTransfers + toolTransfers + vehicleTransfers;
}
