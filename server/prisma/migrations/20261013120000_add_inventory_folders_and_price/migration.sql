-- CreateTable
CREATE TABLE "inventory_folders" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isDeposit" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_folders_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "inventory_items" ADD COLUMN "price" DECIMAL(10,2),
ADD COLUMN "folderId" TEXT;

-- CreateIndex
CREATE INDEX "inventory_items_folderId_idx" ON "inventory_items"("folderId");

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "inventory_folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Carpeta madre: todo el inventario existente queda en el Deposito.
INSERT INTO "inventory_folders" ("id", "name", "isDeposit", "updatedAt")
VALUES ('folder_deposito', 'Depósito', true, CURRENT_TIMESTAMP);

UPDATE "inventory_items" SET "folderId" = 'folder_deposito';
