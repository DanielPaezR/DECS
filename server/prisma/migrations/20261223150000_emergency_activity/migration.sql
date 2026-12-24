-- AlterTable
ALTER TABLE "emergencies" ADD COLUMN "activityId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "emergencies_activityId_key" ON "emergencies"("activityId");

-- AddForeignKey
ALTER TABLE "emergencies" ADD CONSTRAINT "emergencies_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "activities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
