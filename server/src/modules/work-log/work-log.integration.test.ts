import { ActivityStatus, EvidenceStatus, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject } from "../../../tests/factories";

async function approvedEvidence(activityId: string, uploadedById: string) {
  await prisma.evidence.create({
    data: { activityId, uploadedById, imageUrl: "https://example.com/x.jpg", status: EvidenceStatus.APROBADA },
  });
}

describe("cronometro de actividades y registro de trabajos", () => {
  it("Iniciar marca startedAt y Terminar completedAt; el registro calcula la duracion", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const project = await createTestProject({ name: "Paraguana 7 D", createdById: manager.user.id });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });

    const start = new Date(Date.now() - 60 * 60 * 1000);
    const end = new Date(Date.now() - 30 * 60 * 1000);

    const started = await request(app)
      .patch(`/api/activities/${activity.id}/status`)
      .set(...authHeader(worker.accessToken))
      .send({ status: "EN_PROGRESO", at: start.toISOString() });
    expect(started.status).toBe(200);
    expect(new Date(started.body.activity.startedAt).getTime()).toBe(start.getTime());

    await approvedEvidence(activity.id, worker.user.id);
    const done = await request(app)
      .patch(`/api/activities/${activity.id}/status`)
      .set(...authHeader(worker.accessToken))
      .send({ status: "COMPLETADA", at: end.toISOString() });
    expect(done.status).toBe(200);
    expect(new Date(done.body.activity.startedAt).getTime()).toBe(start.getTime());
    expect(new Date(done.body.activity.completedAt).getTime()).toBe(end.getTime());

    // Mercaderista no ve horas trabajadas.
    const denied = await request(app).get("/api/work-log").set(...authHeader(mercaderista.accessToken));
    expect(denied.status).toBe(403);
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const deniedSupervisor = await request(app).get("/api/work-log").set(...authHeader(supervisor.accessToken));
    expect(deniedSupervisor.status).toBe(403);

    const log = await request(app)
      .get("/api/work-log")
      .query({ projectId: project.id })
      .set(...authHeader(manager.accessToken));
    expect(log.status).toBe(200);
    expect(log.body.rows).toHaveLength(1);
    expect(log.body.rows[0].minutes).toBe(30);
    expect(log.body.rows[0].workers[0].id).toBe(worker.user.id);
    expect(log.body.rows[0].project.name).toBe("Paraguana 7 D");

    const file = await request(app)
      .get("/api/work-log/export")
      .query({ projectId: project.id, format: "xlsx" })
      .set(...authHeader(manager.accessToken));
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toContain("spreadsheetml");
  });

  it("una hora futura o muy vieja del telefono se ignora y se usa la del servidor", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: manager.user.id });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });

    const before = Date.now();
    const res = await request(app)
      .patch(`/api/activities/${activity.id}/status`)
      .set(...authHeader(worker.accessToken))
      .send({ status: "EN_PROGRESO", at: new Date(Date.now() + 3600_000).toISOString() });
    expect(res.status).toBe(200);
    const startedAt = new Date(res.body.activity.startedAt).getTime();
    expect(startedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(startedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("gestion corrige las horas; un tecnico no ve el registro; inicio despues del fin se rechaza", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: manager.user.id });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    await prisma.activity.update({
      where: { id: activity.id },
      data: { status: ActivityStatus.COMPLETADA, completedAt: new Date("2026-12-10T20:30:00Z") },
    });

    const forbidden = await request(app).get("/api/work-log").set(...authHeader(worker.accessToken));
    expect(forbidden.status).toBe(403);

    const bad = await request(app)
      .patch(`/api/work-log/${activity.id}`)
      .set(...authHeader(manager.accessToken))
      .send({ startedAt: "2026-12-10T21:00:00Z", completedAt: "2026-12-10T20:30:00Z" });
    expect(bad.status).toBe(400);
    expect(bad.body.errorCode).toBe("WORK_LOG_INVALID_TIMES");

    const ok = await request(app)
      .patch(`/api/work-log/${activity.id}`)
      .set(...authHeader(manager.accessToken))
      .send({ userId: worker.user.id, startedAt: "2026-12-10T20:00:00Z", completedAt: "2026-12-10T20:30:00Z" });
    expect(ok.status).toBe(200);
    expect(ok.body.rows[0].minutes).toBe(30);
    expect(ok.body.rows[0].day).toBe("2026-12-10");
  });

  it("pausar descuenta el tiempo; iniciar otra actividad pausa sola la que estaba en progreso", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: manager.user.id });
    const a = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    const b = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
    const setStatus = (id: string, body: Record<string, unknown>) =>
      request(app).patch(`/api/activities/${id}/status`).set(...authHeader(worker.accessToken)).send(body);

    expect((await setStatus(a.id, { status: "EN_PROGRESO", at: ago(120) })).status).toBe(200);
    // Inicia B: A se pausa sola.
    expect((await setStatus(b.id, { status: "EN_PROGRESO", at: ago(90) })).status).toBe(200);
    const autoPaused = await prisma.activity.findUniqueOrThrow({ where: { id: a.id }, include: { pauses: true } });
    expect(autoPaused.status).toBe("PAUSADA");
    expect(autoPaused.pauses).toHaveLength(1);
    expect(autoPaused.pauses[0]).toMatchObject({ reason: "OTRA_ACTIVIDAD", automatic: true, resumedAt: null });

    // B: pausa por emergencia 20 minutos y termina.
    const paused = await setStatus(b.id, { status: "PAUSADA", pauseReason: "EMERGENCIA", at: ago(80) });
    expect(paused.status).toBe(200);
    expect(paused.body.activity.pauses[0].reason).toBe("EMERGENCIA");
    // No se puede pausar dos veces.
    expect((await setStatus(b.id, { status: "PAUSADA", at: ago(79) })).status).toBe(400);
    expect((await setStatus(b.id, { status: "EN_PROGRESO", at: ago(60) })).status).toBe(200);
    await approvedEvidence(b.id, worker.user.id);
    expect((await setStatus(b.id, { status: "COMPLETADA", at: ago(50) })).status).toBe(200);

    // A: se reanuda y termina (estuvo pausada de -90 a -40).
    expect((await setStatus(a.id, { status: "EN_PROGRESO", at: ago(40) })).status).toBe(200);
    await approvedEvidence(a.id, worker.user.id);
    expect((await setStatus(a.id, { status: "COMPLETADA", at: ago(30) })).status).toBe(200);

    const log = await request(app)
      .get("/api/work-log")
      .query({ projectId: project.id })
      .set(...authHeader(manager.accessToken));
    const byId = Object.fromEntries(log.body.rows.map((row: { activityId: string }) => [row.activityId, row]));
    expect(byId[b.id]).toMatchObject({ minutes: 20, pausedMinutes: 20 });
    expect(byId[a.id]).toMatchObject({ minutes: 40, pausedMinutes: 50 });
  });

  it("con dos tecnicos cada uno lleva su tiempo: si uno pausa, el otro sigue", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const w1 = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const w2 = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: manager.user.id });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [w1.user.id, w2.user.id] });
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
    const setStatus = (token: string, body: Record<string, unknown>) =>
      request(app).patch(`/api/activities/${activity.id}/status`).set(...authHeader(token)).send(body);
    const status = async () => (await prisma.activity.findUniqueOrThrow({ where: { id: activity.id } })).status;

    expect((await setStatus(w1.accessToken, { status: "EN_PROGRESO", at: ago(60) })).status).toBe(200);
    expect((await setStatus(w2.accessToken, { status: "EN_PROGRESO", at: ago(60) })).status).toBe(200);

    // El tecnico 2 sale a una emergencia: solo se pausa su tiempo.
    expect((await setStatus(w2.accessToken, { status: "PAUSADA", pauseReason: "EMERGENCIA", at: ago(50) })).status).toBe(200);
    expect(await status()).toBe("EN_PROGRESO");
    const w1Pauses = await prisma.activityPause.count({ where: { activityId: activity.id, userId: w1.user.id } });
    expect(w1Pauses).toBe(0);

    // Si el tecnico 1 tambien pausa, la actividad queda pausada; al reanudar
    // el, el tecnico 2 sigue en pausa.
    expect((await setStatus(w1.accessToken, { status: "PAUSADA", at: ago(40) })).status).toBe(200);
    expect(await status()).toBe("PAUSADA");
    expect((await setStatus(w1.accessToken, { status: "EN_PROGRESO", at: ago(35) })).status).toBe(200);
    expect(await status()).toBe("EN_PROGRESO");
    expect(await prisma.activityPause.count({ where: { activityId: activity.id, userId: w2.user.id, resumedAt: null } })).toBe(1);

    await approvedEvidence(activity.id, w1.user.id);
    expect((await setStatus(w1.accessToken, { status: "COMPLETADA", at: ago(30) })).status).toBe(200);

    const log = await request(app)
      .get("/api/work-log")
      .query({ projectId: project.id })
      .set(...authHeader(manager.accessToken));
    const byWorker = Object.fromEntries(
      log.body.rows.map((row: { workers: { id: string }[] }) => [row.workers[0].id, row]),
    );
    expect(byWorker[w1.user.id]).toMatchObject({ minutes: 25, pausedMinutes: 5, activityMinutes: 25 });
    expect(byWorker[w2.user.id]).toMatchObject({ minutes: 10, pausedMinutes: 20, activityMinutes: 25 });
  });
});
