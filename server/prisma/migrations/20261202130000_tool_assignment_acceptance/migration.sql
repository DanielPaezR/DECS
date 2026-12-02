-- Herramienta asignada desde el Deposito: queda pendiente hasta que el tecnico
-- la acepta (las asignaciones ya existentes quedan como aceptadas).
ALTER TABLE "tool_assignments" ADD COLUMN "pendingAcceptance" BOOLEAN NOT NULL DEFAULT false;
