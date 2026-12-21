-- AlterTable
ALTER TABLE "inventory_purchases" ADD COLUMN "batchId" TEXT;

-- CreateIndex
CREATE INDEX "inventory_purchases_batchId_idx" ON "inventory_purchases"("batchId");
