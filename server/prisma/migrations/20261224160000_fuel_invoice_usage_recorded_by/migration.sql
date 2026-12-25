-- AlterTable
ALTER TABLE "fuel_logs" ADD COLUMN "invoicePhotoUrl" TEXT,
ADD COLUMN "invoicePhotoPublicId" TEXT;

-- AlterTable
ALTER TABLE "material_usages" ADD COLUMN "recordedById" TEXT;

-- AddForeignKey
ALTER TABLE "material_usages" ADD CONSTRAINT "material_usages_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
