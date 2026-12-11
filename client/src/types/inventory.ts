export const INVENTORY_ITEM_TYPES = ["HERRAMIENTA", "MATERIAL"] as const;
export type InventoryItemType = (typeof INVENTORY_ITEM_TYPES)[number];

export interface InventoryItem {
  id: string;
  name: string;
  type: InventoryItemType;
  unit: string;
  stockQuantity: number;
  lowStockThreshold: number | null;
  notes: string | null;
  photoUrl: string | null;
  photoPublicId: string | null;
  // Decimal serializado como string; el servidor lo omite para quien no es
  // Mercaderista/Admin/Gerente.
  price?: string | null;
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryFolder {
  id: string;
  name: string;
  isDeposit: boolean;
  itemCount: number;
  // Icono de la carpeta: foto o emoji (la foto manda).
  emoji: string | null;
  photoUrl: string | null;
}

/** Vista resumida de un item, tal como llega embebida en ToolAssignment/
 * MaterialRequest (no el InventoryItem completo -- sin stockQuantity/notas/
 * timestamps, que esos endpoints no seleccionan). */
export interface InventoryItemSummary {
  id: string;
  name: string;
  unit: string;
  type: InventoryItemType;
  photoUrl: string | null;
}

export const MATERIAL_REQUEST_STATUSES = ["PENDIENTE", "APROBADA", "RECHAZADA", "ENTREGADA"] as const;
export type MaterialRequestStatus = (typeof MATERIAL_REQUEST_STATUSES)[number];

export interface MaterialRequest {
  id: string;
  requestedById: string;
  requestedBy: { id: string; name: string; role: string };
  itemId: string | null;
  item: InventoryItemSummary | null;
  itemNameFreeText: string | null;
  projectId: string | null;
  project: { id: string; name: string } | null;
  quantity: number;
  reason: string;
  batchId: string | null;
  status: MaterialRequestStatus;
  resolvedById: string | null;
  resolvedBy: { id: string; name: string } | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
}

export const TOOL_TRANSFER_STATUSES = ["PENDIENTE", "APROBADA", "RECHAZADA"] as const;
export type ToolTransferStatus = (typeof TOOL_TRANSFER_STATUSES)[number];

export interface ToolAssignmentVehicle {
  id: string;
  plate: string;
  brand: string;
  model: string;
}

// El destino de una transferencia pendiente es una persona O un vehiculo (la
// Ban como mini-inventario movil) -- exactamente uno de los dos pares llega
// no-null, nunca ambos.
export interface PendingToolTransferRequest {
  id: string;
  toUserId: string | null;
  toUser: { id: string; name: string } | null;
  toVehicleId: string | null;
  toVehicle: ToolAssignmentVehicle | null;
  requestedAt: string;
}

export interface ToolAssignment {
  id: string;
  itemId: string;
  item: InventoryItemSummary;
  // El holder es una persona O un vehiculo, exactamente uno de los dos pares
  // no-null.
  userId: string | null;
  user: { id: string; name: string } | null;
  vehicleId: string | null;
  vehicle: ToolAssignmentVehicle | null;
  assignedAt: string;
  returnedAt: string | null;
  condition: string | null;
  /** Enviada desde el Deposito y todavia sin aceptar por el tecnico. */
  pendingAcceptance?: boolean;
  pendingTransferRequest: PendingToolTransferRequest | null;
}

export interface ToolTransferRequest {
  id: string;
  toolAssignmentId: string;
  toolAssignment: {
    id: string;
    returnedAt: string | null;
    item: InventoryItemSummary;
  };
  fromUserId: string | null;
  fromUser: { id: string; name: string } | null;
  fromVehicleId: string | null;
  fromVehicle: ToolAssignmentVehicle | null;
  toUserId: string | null;
  toUser: { id: string; name: string } | null;
  toVehicleId: string | null;
  toVehicle: ToolAssignmentVehicle | null;
  status: ToolTransferStatus;
  requestedAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
}

export const TOOL_INCIDENT_TYPES = ["DANIO", "PERDIDA"] as const;
export type ToolIncidentType = (typeof TOOL_INCIDENT_TYPES)[number];

export interface ToolIncidentReport {
  id: string;
  toolAssignmentId: string;
  toolAssignment: {
    id: string;
    item: { id: string; name: string };
    user: { id: string; name: string } | null;
    vehicle?: { id: string; plate: string; assignedTo: { id: string; name: string } | null } | null;
  };
  reportedById: string;
  /** Foto de la herramienta (obligatoria en los reportes de daño nuevos). */
  photoUrl?: string | null;
  reportedBy: { id: string; name: string };
  type: ToolIncidentType;
  description: string;
  reportedAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
}
