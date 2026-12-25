-- Terminar ya no espera la aprobacion de las evidencias: las actividades que
-- quedaron "por revisar" pasan a Realizada (el tiempo ya estaba cerrado).
UPDATE "activities" SET "status" = 'COMPLETADA', "updatedAt" = NOW() WHERE "status" = 'EN_REVISION';

-- Las emergencias de esas actividades quedan Resueltas.
UPDATE "emergencies" e
SET "status" = 'RESUELTA', "resolvedAt" = NOW()
FROM "activities" a
WHERE e."activityId" = a."id" AND a."status" = 'COMPLETADA' AND e."status" <> 'RESUELTA';
