-- AlterTable
ALTER TABLE "material_deliveries" ADD COLUMN "projectId" TEXT;

-- CreateIndex
CREATE INDEX "material_deliveries_projectId_idx" ON "material_deliveries"("projectId");

-- AddForeignKey
ALTER TABLE "material_deliveries" ADD CONSTRAINT "material_deliveries_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
