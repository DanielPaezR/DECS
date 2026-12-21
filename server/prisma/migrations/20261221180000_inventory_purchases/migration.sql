-- CreateTable
CREATE TABLE "inventory_purchases" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2),
    "supplier" TEXT,
    "note" TEXT,
    "invoicePhotoUrl" TEXT,
    "invoicePhotoPublicId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_purchases_itemId_createdAt_idx" ON "inventory_purchases"("itemId", "createdAt");

-- CreateIndex
CREATE INDEX "inventory_purchases_createdAt_idx" ON "inventory_purchases"("createdAt");

-- AddForeignKey
ALTER TABLE "inventory_purchases" ADD CONSTRAINT "inventory_purchases_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchases" ADD CONSTRAINT "inventory_purchases_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
