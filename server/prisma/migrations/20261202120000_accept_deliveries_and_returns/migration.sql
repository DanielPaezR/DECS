-- Entregas del Deposito a un tecnico: quedan pendientes hasta que el tecnico
-- las acepta (las ya hechas quedan como aceptadas).
ALTER TABLE "material_deliveries" ADD COLUMN "status" "MaterialTransferStatus" NOT NULL DEFAULT 'APROBADA';
ALTER TABLE "material_deliveries" ADD COLUMN "resolvedAt" TIMESTAMP(3);
CREATE INDEX "material_deliveries_status_idx" ON "material_deliveries"("status");

-- Devolucion de material de un tecnico al Deposito: un pase sin tecnico destino.
ALTER TABLE "user_material_transfers" ALTER COLUMN "toUserId" DROP NOT NULL;
