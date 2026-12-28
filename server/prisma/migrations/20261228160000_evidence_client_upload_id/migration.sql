-- AlterTable
ALTER TABLE "evidences" ADD COLUMN "clientUploadId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "evidences_clientUploadId_key" ON "evidences"("clientUploadId");
