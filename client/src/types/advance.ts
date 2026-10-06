export type AdvanceRequestStatus = "PENDIENTE" | "APROBADA" | "RECHAZADA";

export interface AdvanceRequest {
  id: string;
  userId: string;
  user: { id: string; name: string };
  // Decimal serializado por Prisma/Express como string (ej. "100.00").
  amount: string;
  note: string | null;
  status: AdvanceRequestStatus;
  requestedAt: string;
  resolvedBy: { id: string; name: string } | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
}

/** Adelanto o descuento ya cargado a un trabajador (incluye deudas/compras que cargo el jefe). */
export interface MySalaryAdjustment {
  id: string;
  type: "ADELANTO" | "DESCUENTO";
  amount: string;
  reason: string;
  effectiveDate: string;
}
