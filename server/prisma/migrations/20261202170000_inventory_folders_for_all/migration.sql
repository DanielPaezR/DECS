-- Carpeta de inventario para todos los que pueden tener material y
-- herramientas (tecnicos, supervisores, administrador y gerente). Se puede
-- quitar por persona desde su perfil.
UPDATE "users" SET "hasInventoryFolder" = true
WHERE "isActive" = true AND "role" IN ('TRABAJADOR_CAMPO', 'SUPERVISOR', 'JEFE', 'GERENTE');
