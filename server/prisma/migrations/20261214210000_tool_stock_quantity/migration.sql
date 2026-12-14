-- Herramientas por cantidad: el stock de una herramienta pasa a ser las
-- unidades que quedan en el Deposito. Antes entregar no descontaba, asi que a
-- cada herramienta se le restan las unidades que hoy estan entregadas.
UPDATE "inventory_items" AS i
SET "stockQuantity" = GREATEST(i."stockQuantity" - a.cnt, 0)
FROM (
  SELECT "itemId", COUNT(*)::int AS cnt
  FROM "tool_assignments"
  WHERE "returnedAt" IS NULL
  GROUP BY "itemId"
) AS a
WHERE a."itemId" = i."id" AND i."type" = 'HERRAMIENTA';

-- Las que quedaron sin carpeta (en manos de un tecnico) vuelven al catalogo
-- del Deposito, con la cantidad que tengan (0 si no queda ninguna).
UPDATE "inventory_items"
SET "folderId" = (SELECT "id" FROM "inventory_folders" WHERE "isDeposit" = true ORDER BY "createdAt" LIMIT 1)
WHERE "type" = 'HERRAMIENTA' AND "folderId" IS NULL;
