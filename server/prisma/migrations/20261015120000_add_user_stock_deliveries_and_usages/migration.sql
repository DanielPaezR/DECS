-- CreateEnum
CREATE TYPE "MaterialUsageSource" AS ENUM ('PERSONAL', 'VEHICLE');

-- CreateTable
CREATE TABLE "user_material_stocks" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_material_stocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_deliveries" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2),
    "toUserId" TEXT NOT NULL,
    "deliveredById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "material_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_usages" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "activityId" TEXT,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2),
    "usedById" TEXT NOT NULL,
    "source" "MaterialUsageSource" NOT NULL,
    "vehicleId" TEXT,
    "note" TEXT,
    "editedById" TEXT,
    "editedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "material_usages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_material_stocks_itemId_idx" ON "user_material_stocks"("itemId");
CREATE UNIQUE INDEX "user_material_stocks_userId_itemId_key" ON "user_material_stocks"("userId", "itemId");
CREATE INDEX "material_deliveries_toUserId_idx" ON "material_deliveries"("toUserId");
CREATE INDEX "material_deliveries_itemId_idx" ON "material_deliveries"("itemId");
CREATE INDEX "material_deliveries_batchId_idx" ON "material_deliveries"("batchId");
CREATE INDEX "material_deliveries_createdAt_idx" ON "material_deliveries"("createdAt");
CREATE INDEX "material_usages_projectId_idx" ON "material_usages"("projectId");
CREATE INDEX "material_usages_activityId_idx" ON "material_usages"("activityId");
CREATE INDEX "material_usages_usedById_idx" ON "material_usages"("usedById");
CREATE INDEX "material_usages_itemId_idx" ON "material_usages"("itemId");

-- AddForeignKey
ALTER TABLE "user_material_stocks" ADD CONSTRAINT "user_material_stocks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_material_stocks" ADD CONSTRAINT "user_material_stocks_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "material_deliveries" ADD CONSTRAINT "material_deliveries_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "material_deliveries" ADD CONSTRAINT "material_deliveries_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "material_deliveries" ADD CONSTRAINT "material_deliveries_deliveredById_fkey" FOREIGN KEY ("deliveredById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "material_usages" ADD CONSTRAINT "material_usages_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "material_usages" ADD CONSTRAINT "material_usages_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "activities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "material_usages" ADD CONSTRAINT "material_usages_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "material_usages" ADD CONSTRAINT "material_usages_usedById_fkey" FOREIGN KEY ("usedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "material_usages" ADD CONSTRAINT "material_usages_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "material_usages" ADD CONSTRAINT "material_usages_editedById_fkey" FOREIGN KEY ("editedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
