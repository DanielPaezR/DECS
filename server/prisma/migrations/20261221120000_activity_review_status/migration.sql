-- Terminada por el tecnico (falta revisar la evidencia) y rechazada en la revision.
ALTER TYPE "ActivityStatus" ADD VALUE IF NOT EXISTS 'EN_REVISION';
ALTER TYPE "ActivityStatus" ADD VALUE IF NOT EXISTS 'RECHAZADA';
