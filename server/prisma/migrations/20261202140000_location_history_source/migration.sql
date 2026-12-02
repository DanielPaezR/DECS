-- Que origino cada punto de la ruta (marcacion, actividad, evidencia, material,
-- o la app abierta) y un texto corto (ej. el titulo de la actividad).
ALTER TABLE "location_history" ADD COLUMN "source" TEXT;
ALTER TABLE "location_history" ADD COLUMN "label" TEXT;
