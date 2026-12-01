-- Fecha y hora en que se va a atender la emergencia (opcional).
ALTER TABLE "emergencies" ADD COLUMN "scheduledAt" TIMESTAMP(3);
