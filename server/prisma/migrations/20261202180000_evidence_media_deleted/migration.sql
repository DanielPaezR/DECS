-- Evidencias aprobadas cuyo archivo (foto/video) ya se descargo y se borro de
-- la app para liberar espacio: queda el registro (quien, cuando, descripcion,
-- quien la aprobo) pero ya no el archivo.
ALTER TABLE "evidences" ADD COLUMN "mediaDeletedAt" TIMESTAMP(3);
