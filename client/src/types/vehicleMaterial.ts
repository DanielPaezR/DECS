import type { InventoryItemSummary } from "./inventory";

export interface VehicleSummary {
  id: string;
  plate: string;
  brand: string;
  model: string;
  assignedTo: { id: string; name: string } | null;
}

/** Cuanto de un MATERIAL tiene cargado una Ban (su "deposito"). */
export interface VehicleMaterialStock {
  id: string;
  vehicleId: string;
  itemId: string;
  quantity: number;
  item: InventoryItemSummary;
}

export type MaterialTransferStatus = "PENDIENTE" | "APROBADA" | "RECHAZADA";

/** Envio de materiales de una Ban a otra (tecnico a tecnico) o de vuelta al
 * deposito de la empresa (toVehicle null). */
export interface MaterialTransfer {
  id: string;
  itemId: string;
  item: InventoryItemSummary;
  quantity: number;
  fromVehicleId: string;
  fromVehicle: VehicleSummary;
  toVehicleId: string | null;
  toVehicle: VehicleSummary | null;
  requestedById: string;
  requestedBy: { id: string; name: string };
  note: string | null;
  status: MaterialTransferStatus;
  requestedAt: string;
  resolvedBy: { id: string; name: string } | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
}
