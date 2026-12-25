export interface StockItem {
  id: string;
  name: string;
  unit: string;
  type: "HERRAMIENTA" | "MATERIAL";
  photoUrl: string | null;
  // Solo llega a Mercaderista/Admin/Gerente.
  price?: string | null;
}

export interface UserMaterialTransfer {
  id: string;
  quantity: number;
  status: "PENDIENTE" | "APROBADA" | "RECHAZADA";
  note: string | null;
  requestedAt: string;
  item: { id: string; name: string; unit: string; photoUrl: string | null };
  fromUser: { id: string; name: string };
  /** null = devolucion al Deposito. */
  toUser: { id: string; name: string } | null;
}

export interface StockRow {
  id: string;
  itemId: string;
  quantity: number;
  item: StockItem;
}

/** Lo que tiene el propio trabajador: a su nombre y en cada Ban a su cargo. */
export interface MyStock {
  personal: StockRow[];
  vehicles: { id: string; plate: string; brand: string; model: string; stock: StockRow[] }[];
}

export interface Delivery {
  id: string;
  batchId: string;
  item: StockItem;
  quantity: number;
  unitPrice?: string | null;
  toUser: { id: string; name: string };
  deliveredBy: { id: string; name: string };
  project?: { id: string; name: string } | null;
  note: string | null;
  createdAt: string;
  /** PENDIENTE hasta que el tecnico acepta el envio del Deposito. */
  status?: "PENDIENTE" | "APROBADA" | "RECHAZADA";
}

export type MaterialUsageSource = "PERSONAL" | "VEHICLE" | "DEPOSIT";

export interface MaterialUsage {
  id: string;
  projectId: string;
  project?: { id: string; name: string };
  activityId: string | null;
  activity?: { id: string; title: string } | null;
  item: StockItem;
  quantity: number;
  unitPrice?: string | null;
  usedBy?: { id: string; name: string };
  source: MaterialUsageSource;
  vehicleId: string | null;
  vehicle?: { id: string; plate: string } | null;
  note: string | null;
  editedBy?: { id: string; name: string } | null;
  /** Administrador/Gerente que lo cargo por el tecnico. */
  recordedBy?: { id: string; name: string } | null;
  editedAt: string | null;
  createdAt: string;
}

export interface TechnicianSummary {
  id: string;
  name: string;
  photoUrl: string | null;
  role: string;
  toolCount: number;
  materialCount: number;
  vanMaterialCount: number;
  // Un tecnico dado de baja sigue en la lista mientras tenga algo a su nombre.
  isActive: boolean;
  inventoryEmoji: string | null;
}

export interface TechnicianDetail {
  user: { id: string; name: string; photoUrl: string | null; inventoryEmoji: string | null; role: string; isActive: boolean };
  tools: { id: string; assignedAt: string; condition: string | null; pendingAcceptance?: boolean; item: StockItem }[];
  materials: StockRow[];
  vehicles: {
    id: string;
    plate: string;
    brand: string;
    model: string;
    materials: StockRow[];
    tools: { id: string; item: StockItem }[];
  }[];
  deliveries: Delivery[];
  usages: MaterialUsage[];
}

export interface ProjectUsageSummary {
  id: string;
  name: string;
  status: string;
  lineCount: number;
  totalCost: number;
}

export interface ProjectUsageDetail {
  project: { id: string; name: string; status: string };
  usages: MaterialUsage[];
  totals: { item: StockItem; quantity: number; cost: number }[];
  totalCost: number;
}
