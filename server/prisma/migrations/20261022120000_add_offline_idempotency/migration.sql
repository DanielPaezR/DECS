-- AlterTable
ALTER TABLE "time_entries" ADD COLUMN "clientEventId" TEXT,
ADD COLUMN "recordedOffline" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "material_usages" ADD COLUMN "clientEventId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "time_entries_clientEventId_key" ON "time_entries"("clientEventId");
CREATE UNIQUE INDEX "material_usages_clientEventId_key" ON "material_usages"("clientEventId");
