-- AlterTable
ALTER TABLE "material_requests" ADD COLUMN "batchId" TEXT;

-- CreateIndex
CREATE INDEX "material_requests_batchId_idx" ON "material_requests"("batchId");
