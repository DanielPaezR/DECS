-- CreateEnum
CREATE TYPE "MaterialTransferStatus" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA');

-- CreateTable
CREATE TABLE "vehicle_material_stocks" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_material_stocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_transfers" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "fromVehicleId" TEXT NOT NULL,
    "toVehicleId" TEXT,
    "requestedById" TEXT NOT NULL,
    "note" TEXT,
    "status" "MaterialTransferStatus" NOT NULL DEFAULT 'PENDIENTE',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,

    CONSTRAINT "material_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_material_stocks_vehicleId_itemId_key" ON "vehicle_material_stocks"("vehicleId", "itemId");

-- CreateIndex
CREATE INDEX "material_transfers_fromVehicleId_idx" ON "material_transfers"("fromVehicleId");

-- CreateIndex
CREATE INDEX "material_transfers_toVehicleId_idx" ON "material_transfers"("toVehicleId");

-- CreateIndex
CREATE INDEX "material_transfers_status_idx" ON "material_transfers"("status");

-- AddForeignKey
ALTER TABLE "vehicle_material_stocks" ADD CONSTRAINT "vehicle_material_stocks_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_material_stocks" ADD CONSTRAINT "vehicle_material_stocks_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_transfers" ADD CONSTRAINT "material_transfers_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_transfers" ADD CONSTRAINT "material_transfers_fromVehicleId_fkey" FOREIGN KEY ("fromVehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_transfers" ADD CONSTRAINT "material_transfers_toVehicleId_fkey" FOREIGN KEY ("toVehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_transfers" ADD CONSTRAINT "material_transfers_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_transfers" ADD CONSTRAINT "material_transfers_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
