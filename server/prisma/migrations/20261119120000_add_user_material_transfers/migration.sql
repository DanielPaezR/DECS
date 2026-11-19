-- CreateTable
CREATE TABLE "user_material_transfers" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "note" TEXT,
    "status" "MaterialTransferStatus" NOT NULL DEFAULT 'PENDIENTE',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,

    CONSTRAINT "user_material_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_material_transfers_fromUserId_idx" ON "user_material_transfers"("fromUserId");

-- CreateIndex
CREATE INDEX "user_material_transfers_toUserId_idx" ON "user_material_transfers"("toUserId");

-- CreateIndex
CREATE INDEX "user_material_transfers_status_idx" ON "user_material_transfers"("status");

-- AddForeignKey
ALTER TABLE "user_material_transfers" ADD CONSTRAINT "user_material_transfers_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_material_transfers" ADD CONSTRAINT "user_material_transfers_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_material_transfers" ADD CONSTRAINT "user_material_transfers_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_material_transfers" ADD CONSTRAINT "user_material_transfers_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
