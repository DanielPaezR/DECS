-- Foto de la herramienta danada en el reporte (obligatoria al reportar dano).
ALTER TABLE "tool_incident_reports" ADD COLUMN "photoUrl" TEXT;
ALTER TABLE "tool_incident_reports" ADD COLUMN "photoPublicId" TEXT;
