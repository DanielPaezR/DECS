-- CreateEnum
CREATE TYPE "ToolTransferStatus" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA');

-- CreateTable
CREATE TABLE "tool_transfer_requests" (
    "id" TEXT NOT NULL,
    "toolAssignmentId" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "status" "ToolTransferStatus" NOT NULL DEFAULT 'PENDIENTE',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,

    CONSTRAINT "tool_transfer_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tool_transfer_requests_toolAssignmentId_idx" ON "tool_transfer_requests"("toolAssignmentId");

-- CreateIndex
CREATE INDEX "tool_transfer_requests_fromUserId_idx" ON "tool_transfer_requests"("fromUserId");

-- CreateIndex
CREATE INDEX "tool_transfer_requests_toUserId_idx" ON "tool_transfer_requests"("toUserId");

-- CreateIndex
CREATE INDEX "tool_transfer_requests_status_idx" ON "tool_transfer_requests"("status");

-- AddForeignKey
ALTER TABLE "tool_transfer_requests" ADD CONSTRAINT "tool_transfer_requests_toolAssignmentId_fkey" FOREIGN KEY ("toolAssignmentId") REFERENCES "tool_assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_transfer_requests" ADD CONSTRAINT "tool_transfer_requests_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_transfer_requests" ADD CONSTRAINT "tool_transfer_requests_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
