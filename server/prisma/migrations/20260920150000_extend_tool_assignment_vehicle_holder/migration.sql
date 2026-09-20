-- AlterTable: ToolAssignment.userId pasa a nullable, se agrega vehicleId --
-- exactamente uno de los dos (persona O vehiculo), validado en el service.
ALTER TABLE "tool_assignments" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "tool_assignments" ADD COLUMN "vehicleId" TEXT;

-- CreateIndex
CREATE INDEX "tool_assignments_vehicleId_idx" ON "tool_assignments"("vehicleId");

-- AddForeignKey
ALTER TABLE "tool_assignments" ADD CONSTRAINT "tool_assignments_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable: ToolTransferRequest.fromUserId/toUserId pasan a nullable, se
-- agregan fromVehicleId/toVehicleId -- mismo criterio "exactamente uno".
ALTER TABLE "tool_transfer_requests" ALTER COLUMN "fromUserId" DROP NOT NULL;
ALTER TABLE "tool_transfer_requests" ALTER COLUMN "toUserId" DROP NOT NULL;
ALTER TABLE "tool_transfer_requests" ADD COLUMN "fromVehicleId" TEXT;
ALTER TABLE "tool_transfer_requests" ADD COLUMN "toVehicleId" TEXT;

-- CreateIndex
CREATE INDEX "tool_transfer_requests_fromVehicleId_idx" ON "tool_transfer_requests"("fromVehicleId");

-- CreateIndex
CREATE INDEX "tool_transfer_requests_toVehicleId_idx" ON "tool_transfer_requests"("toVehicleId");

-- AddForeignKey
ALTER TABLE "tool_transfer_requests" ADD CONSTRAINT "tool_transfer_requests_fromVehicleId_fkey" FOREIGN KEY ("fromVehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_transfer_requests" ADD CONSTRAINT "tool_transfer_requests_toVehicleId_fkey" FOREIGN KEY ("toVehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
