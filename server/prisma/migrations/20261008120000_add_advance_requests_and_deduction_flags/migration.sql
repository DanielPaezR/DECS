-- CreateEnum
CREATE TYPE "AdvanceRequestStatus" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "applyInsuranceDeductions" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "deductionsIncludeOvertime" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "advance_requests" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "note" TEXT,
    "status" "AdvanceRequestStatus" NOT NULL DEFAULT 'PENDIENTE',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "salaryAdjustmentId" TEXT,

    CONSTRAINT "advance_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "advance_requests_salaryAdjustmentId_key" ON "advance_requests"("salaryAdjustmentId");

-- CreateIndex
CREATE INDEX "advance_requests_userId_idx" ON "advance_requests"("userId");

-- CreateIndex
CREATE INDEX "advance_requests_status_idx" ON "advance_requests"("status");

-- AddForeignKey
ALTER TABLE "advance_requests" ADD CONSTRAINT "advance_requests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_requests" ADD CONSTRAINT "advance_requests_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_requests" ADD CONSTRAINT "advance_requests_salaryAdjustmentId_fkey" FOREIGN KEY ("salaryAdjustmentId") REFERENCES "salary_adjustments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
