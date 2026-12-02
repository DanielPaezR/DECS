-- Correccion de datos: herramientas ya devueltas (sin asignacion activa) que
-- quedaron fuera del Deposito (sin carpeta o en la carpeta de la carga inicial
-- "Herramientas asignadas") pasan a la carpeta Deposito, donde se esperan.
UPDATE "inventory_items" AS i
SET "folderId" = d."id"
FROM "inventory_folders" AS d
WHERE d."isDeposit" = true
  AND i."type" = 'HERRAMIENTA'
  AND (i."folderId" IS NULL OR i."folderId" IN (SELECT f."id" FROM "inventory_folders" f WHERE f."name" = 'Herramientas asignadas'))
  AND NOT EXISTS (
    SELECT 1 FROM "tool_assignments" a WHERE a."itemId" = i."id" AND a."returnedAt" IS NULL
  );
