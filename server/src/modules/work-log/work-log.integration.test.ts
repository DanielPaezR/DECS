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
      .send({ startedAt: "2026-12-10T20:00:00Z", completedAt: "2026-12-10T20:30:00Z" });
    expect(ok.status).toBe(200);
    expect(ok.body.row.minutes).toBe(30);
    expect(ok.body.row.day).toBe("2026-12-10");
  });
});
