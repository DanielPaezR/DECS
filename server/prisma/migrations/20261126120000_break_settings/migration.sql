-- Hora de salida a almorzar y minutos de descanso permitidos por dia (para el
-- cronometro de descanso y el "proximo movimiento" en la pantalla de marcar).
ALTER TABLE "company_settings" ADD COLUMN "lunchStartTime" TEXT NOT NULL DEFAULT '12:00';
ALTER TABLE "company_settings" ADD COLUMN "breakMinutes" INTEGER NOT NULL DEFAULT 60;
