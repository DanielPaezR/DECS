-- AlterTable
ALTER TABLE "inventory_folders" ADD COLUMN "emoji" TEXT,
ADD COLUMN "photoUrl" TEXT,
ADD COLUMN "photoPublicId" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "hasInventoryFolder" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "inventoryEmoji" TEXT;

-- Quienes hoy ya aparecen en Inventario > Tecnicos siguen apareciendo.
UPDATE "users" SET "hasInventoryFolder" = true WHERE "role" IN ('TRABAJADOR_CAMPO', 'SUPERVISOR');
