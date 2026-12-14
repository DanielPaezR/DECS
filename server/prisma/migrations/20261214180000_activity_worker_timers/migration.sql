-- Cronometro por tecnico: cada asignado tiene su propia hora de inicio/fin.
ALTER TABLE "activity_assignments" ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "startedAt" TIMESTAMP(3);

-- Lo ya iniciado: antes el tiempo era de toda la cuadrilla, asi que cada
-- asignado toma la hora de inicio/fin de la actividad.
UPDATE "activity_assignments" aa
SET "startedAt" = a."startedAt",
    "endedAt" = CASE WHEN a."status" = 'COMPLETADA' THEN a."completedAt" ELSE NULL END
FROM "activities" a
WHERE aa."activityId" = a."id"
  AND a."startedAt" IS NOT NULL
  AND a."status" IN ('EN_PROGRESO', 'PAUSADA', 'COMPLETADA');

-- Las pausas que ya existian pausaban a todos: una copia por tecnico.
INSERT INTO "activity_pauses" ("id", "activityId", "pausedAt", "resumedAt", "reason", "automatic", "pausedById")
SELECT gen_random_uuid()::text, p."activityId", p."pausedAt", p."resumedAt", p."reason", p."automatic", aa."userId"
FROM "activity_pauses" p
JOIN "activity_assignments" aa ON aa."activityId" = p."activityId"
WHERE p."pausedById" IS DISTINCT FROM aa."userId";

DELETE FROM "activity_pauses" p
WHERE p."pausedById" IS NULL
   OR NOT EXISTS (
     SELECT 1 FROM "activity_assignments" aa
     WHERE aa."activityId" = p."activityId" AND aa."userId" = p."pausedById"
   );
