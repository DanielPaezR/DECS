-- AlterTable
ALTER TABLE "inventory_items" ADD COLUMN "externalRef" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_externalRef_key" ON "inventory_items"("externalRef");
