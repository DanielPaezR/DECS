import { EmergencyStatus, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestUser } from "../../../tests/factories";

describe("emergencies — quien puede reportar/gestionar vs. la vista propia del trabajador", () => {
  it("TRABAJADOR_CAMPO y MERCADERISTA no pueden reportar una emergencia (solo managers)", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    for (const actor of [worker, mercaderista]) {
      const res = await request(app)
        .post("/api/emergencies")
        .set(...authHeader(actor.accessToken))
        .send({ title: "Fuga de agua", description: "Se rompio una tuberia" });
      expect(res.status).toBe(403);
    }
  });

  it("un SUPERVISOR puede reportar y asignar a un trabajador (auto-transicion REPORTADA -> ASIGNADA)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Corto circuito", description: "Huele a quemado" });
    expect(createRes.status).toBe(201);
    expect(createRes.body.emergency.status).toBe(EmergencyStatus.REPORTADA);

    const assignRes = await request(app)
      .post(`/api/emergencies/${createRes.body.emergency.id}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: worker.id });
    expect(assignRes.status).toBe(201);

    const listRes = await request(app).get("/api/emergencies").set(...authHeader(supervisor.accessToken));
    const updated = listRes.body.emergencies.find((e: { id: string }) => e.id === createRes.body.emergency.id);
    expect(updated.status).toBe(EmergencyStatus.ASIGNADA);
  });

  it("no se puede asignar dos veces al mismo trabajador (409 ALREADY_ASSIGNED)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Emergencia de prueba", description: "x" });
    const emergencyId = createRes.body.emergency.id;

    await request(app)
      .post(`/api/emergencies/${emergencyId}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: worker.id });

    const res = await request(app)
      .post(`/api/emergencies/${emergencyId}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: worker.id });
    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("ALREADY_ASSIGNED");
  });

  it("se puede asignar al jefe (Supervisor/Administrador) y fijar fecha y hora al asignar", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: admin } = await createTestUser({ role: Role.ADMINISTRADOR });
    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Emergencia de prueba", description: "x" });
    const id = createRes.body.emergency.id;

    const assignAdmin = await request(app)
      .post(`/api/emergencies/${id}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: admin.id, scheduledAt: "2026-12-02T14:30:00.000Z" });
    expect(assignAdmin.status).toBe(201);
    const assignSelf = await request(app)
      .post(`/api/emergencies/${id}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: supervisor.user.id });
    expect(assignSelf.status).toBe(201);

    const saved = await prisma.emergency.findUniqueOrThrow({ where: { id } });
    expect(saved.scheduledAt?.toISOString()).toBe("2026-12-02T14:30:00.000Z");
    expect(saved.status).toBe("ASIGNADA");
  });

  it("se puede eliminar una emergencia (con sus asignaciones); un trabajador no puede", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Emergencia cancelada", description: "x" });
    const id = createRes.body.emergency.id;
    await request(app)
      .post(`/api/emergencies/${id}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: worker.user.id });

    const byWorker = await request(app).delete(`/api/emergencies/${id}`).set(...authHeader(worker.accessToken));
    expect(byWorker.status).toBe(403);

    const res = await request(app).delete(`/api/emergencies/${id}`).set(...authHeader(supervisor.accessToken));
    expect(res.status).toBe(204);
    expect(await prisma.emergency.findUnique({ where: { id } })).toBeNull();
    expect(await prisma.emergencyAssignment.count({ where: { emergencyId: id } })).toBe(0);
  });

  it("al crear se puede poner la fecha y hora de atencion", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const res = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Emergencia con hora", description: "x", scheduledAt: "2026-12-03T12:00:00.000Z" });
    expect(res.status).toBe(201);
    expect(res.body.emergency.scheduledAt).toBe("2026-12-03T12:00:00.000Z");
  });

  it("no se puede asignar a un Mercaderista", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: otherSupervisor } = await createTestUser({ role: Role.MERCADERISTA });
    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Emergencia de prueba", description: "x" });

    const res = await request(app)
      .post(`/api/emergencies/${createRes.body.emergency.id}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: otherSupervisor.id });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("USER_NOT_FIELD_WORKER");
  });

  it("un trabajador ve en /mine solo las emergencias donde esta asignado, y no puede acceder al resto de la seccion", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const assignedRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Asignada a mi", description: "x" });
    await request(app)
      .post(`/api/emergencies/${assignedRes.body.emergency.id}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: worker.user.id });

    await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "No es mia", description: "x" });

    const mineRes = await request(app).get("/api/emergencies/mine").set(...authHeader(worker.accessToken));
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.emergencies).toHaveLength(1);
    expect(mineRes.body.emergencies[0].title).toBe("Asignada a mi");

    const listRes = await request(app).get("/api/emergencies").set(...authHeader(worker.accessToken));
    expect(listRes.status).toBe(403);

    const resolveRes = await request(app)
      .patch(`/api/emergencies/${assignedRes.body.emergency.id}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({});
    expect(resolveRes.status).toBe(403);
  });
});

// Flujo definido por el usuario: ADMIN/GERENTE/SUPERVISOR crea la emergencia
// asignandola directo (REPORTADA -> ASIGNADA automatico, sin paso previo
// obligatorio), la marca EN_PROGRESO cuando corresponde, y la resuelve al
// final. RESUELTA es terminal: nada puede modificarla despues.
describe("emergencies — maquina de estados de resolucion", () => {
  async function createAndAssign(supervisorToken: string, workerId: string) {
    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisorToken))
      .send({ title: "Emergencia de prueba", description: "x" });
    const emergencyId = createRes.body.emergency.id;
    await request(app)
      .post(`/api/emergencies/${emergencyId}/assignments`)
      .set(...authHeader(supervisorToken))
      .send({ userId: workerId });
    return emergencyId as string;
  }

  it("no se puede resolver una emergencia recien reportada, sin asignar (falta 'datos de asignacion')", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Emergencia de prueba", description: "x" });
    expect(createRes.body.emergency.status).toBe(EmergencyStatus.REPORTADA);

    const res = await request(app)
      .patch(`/api/emergencies/${createRes.body.emergency.id}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("INVALID_EMERGENCY_TRANSITION");
  });

  it("se puede resolver directo desde ASIGNADA (ya tiene datos de asignacion, no hace falta pasar por EN_PROGRESO)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const emergencyId = await createAndAssign(supervisor.accessToken, worker.id);

    const res = await request(app)
      .patch(`/api/emergencies/${emergencyId}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({ resolutionNote: "resuelto en el momento" });
    expect(res.status).toBe(200);
    expect(res.body.emergency.status).toBe(EmergencyStatus.RESUELTA);
  });

  it("ASIGNADA -> EN_PROGRESO -> resolve funciona", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const emergencyId = await createAndAssign(supervisor.accessToken, worker.id);

    const progressRes = await request(app)
      .patch(`/api/emergencies/${emergencyId}`)
      .set(...authHeader(supervisor.accessToken))
      .send({ status: "EN_PROGRESO" });
    expect(progressRes.status).toBe(200);
    expect(progressRes.body.emergency.status).toBe(EmergencyStatus.EN_PROGRESO);

    const resolveRes = await request(app)
      .patch(`/api/emergencies/${emergencyId}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({});
    expect(resolveRes.status).toBe(200);
  });

  it("no se puede marcar EN_PROGRESO sin asignar primero (REPORTADA -> EN_PROGRESO bloqueado)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const createRes = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Emergencia de prueba", description: "x" });

    const res = await request(app)
      .patch(`/api/emergencies/${createRes.body.emergency.id}`)
      .set(...authHeader(supervisor.accessToken))
      .send({ status: "EN_PROGRESO" });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("INVALID_EMERGENCY_TRANSITION");
  });

  it("no se puede resolver dos veces (RESUELTA es terminal)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const emergencyId = await createAndAssign(supervisor.accessToken, worker.id);

    await request(app)
      .patch(`/api/emergencies/${emergencyId}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({ resolutionNote: "primera vez" });

    const res = await request(app)
      .patch(`/api/emergencies/${emergencyId}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({ resolutionNote: "segunda vez" });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("INVALID_EMERGENCY_TRANSITION");
  });

  it("no se puede 'reabrir' (PATCH status=EN_PROGRESO) una emergencia ya RESUELTA", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const emergencyId = await createAndAssign(supervisor.accessToken, worker.id);

    await request(app)
      .patch(`/api/emergencies/${emergencyId}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({ resolutionNote: "resuelta" });

    const res = await request(app)
      .patch(`/api/emergencies/${emergencyId}`)
      .set(...authHeader(supervisor.accessToken))
      .send({ status: "EN_PROGRESO" });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("INVALID_EMERGENCY_TRANSITION");

    const unchanged = await request(app).get("/api/emergencies").set(...authHeader(supervisor.accessToken));
    const record = unchanged.body.emergencies.find((e: { id: string }) => e.id === emergencyId);
    expect(record.status).toBe(EmergencyStatus.RESUELTA);
  });

  it("no se puede asignar un trabajador a una emergencia ya RESUELTA", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: lateWorker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const emergencyId = await createAndAssign(supervisor.accessToken, worker.id);

    await request(app)
      .patch(`/api/emergencies/${emergencyId}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({});

    const res = await request(app)
      .post(`/api/emergencies/${emergencyId}/assignments`)
      .set(...authHeader(supervisor.accessToken))
      .send({ userId: lateWorker.id });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("INVALID_EMERGENCY_TRANSITION");
  });
});
