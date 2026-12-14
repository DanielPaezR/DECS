-- CreateEnum
CREATE TYPE "ActivityPauseReason" AS ENUM ('EMERGENCIA', 'OTRA_ACTIVIDAD', 'OTRO');

-- AlterEnum
ALTER TYPE "ActivityStatus" ADD VALUE 'PAUSADA';

-- CreateTable
CREATE TABLE "activity_pauses" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "pausedAt" TIMESTAMP(3) NOT NULL,
    "resumedAt" TIMESTAMP(3),
    "reason" "ActivityPauseReason" NOT NULL DEFAULT 'OTRO',
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "pausedById" TEXT,

    CONSTRAINT "activity_pauses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activity_pauses_activityId_idx" ON "activity_pauses"("activityId");

-- AddForeignKey
ALTER TABLE "activity_pauses" ADD CONSTRAINT "activity_pauses_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "activities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_pauses" ADD CONSTRAINT "activity_pauses_pausedById_fkey" FOREIGN KEY ("pausedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
