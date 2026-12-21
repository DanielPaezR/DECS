import { EvidenceStatus, Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject } from "../../../tests/factories";

vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    findUploadedVideo: vi.fn(async (publicId: string) => ({
      url: `https://res.cloudinary.com/test/video/upload/${publicId}.mp4`,
      publicId,
    })),
  };
});

vi.mock("../../utils/push", () => ({
  sendPushToUser: vi.fn().mockResolvedValue(undefined),
  notifyInventoryRoles: vi.fn().mockResolvedValue(undefined),
  notifyRoles: vi.fn().mockResolvedValue(undefined),
}));

let counter = 0;

async function setup() {
  const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
  const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
  const project = await createTestProject({ createdById: manager.user.id });
  const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
  return { manager, worker, activity };
}

async function setStatus(token: string, activityId: string, status: string, at?: Date) {
  return request(app)
    .patch(`/api/activities/${activityId}/status`)
    .set(...authHeader(token))
    .send({ status, ...(at ? { at: at.toISOString() } : {}) });
}

async function uploadVideo(token: string, activityId: string, finish: boolean, finishedAt?: Date) {
  counter += 1;
  return request(app)
    .post(`/api/activities/${activityId}/evidences/video`)
    .set(...authHeader(token))
    .send({
      publicId: `decs/evidences/flujo-${Date.now()}-${counter}`,
      description: "Tablero terminado",
      ...(finish ? { finish: true } : {}),
      ...(finishedAt ? { finishedAt: finishedAt.toISOString() } : {}),
    });
}

async function review(token: string, evidenceId: string, status: "APROBADA" | "RECHAZADA") {
  return request(app)
    .patch(`/api/evidences/${evidenceId}/review`)
    .set(...authHeader(token))
    .send({ status, reviewComment: status === "RECHAZADA" ? "Falta el video del tablero" : undefined });
}

describe("actividades — se terminan al subir la ultima evidencia", () => {
  it("la ultima evidencia la deja terminada a esa hora (por revisar) y cierra el tiempo", async () => {
    const { worker, activity } = await setup();
    const start = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const finishedAt = new Date(Date.now() - 30 * 60 * 1000);
    expect((await setStatus(worker.accessToken, activity.id, "EN_PROGRESO", start)).status).toBe(200);

    const first = await uploadVideo(worker.accessToken, activity.id, false);
    expect(first.status).toBe(201);
    expect(first.body.activity).toBeNull();
    expect((await prisma.activity.findUniqueOrThrow({ where: { id: activity.id } })).status).toBe("EN_PROGRESO");

    const last = await uploadVideo(worker.accessToken, activity.id, true, finishedAt);
    expect(last.status).toBe(201);
    expect(last.body.activity.status).toBe("EN_REVISION");
    expect(new Date(last.body.activity.completedAt).getTime()).toBe(finishedAt.getTime());
    const assignment = await prisma.activityAssignment.findFirstOrThrow({ where: { activityId: activity.id } });
    expect(assignment.endedAt?.getTime()).toBe(finishedAt.getTime());
  });

  it("aprobar todo la deja realizada (COMPLETADA) sin cambiar la hora de terminado", async () => {
    const { manager, worker, activity } = await setup();
    await setStatus(worker.accessToken, activity.id, "EN_PROGRESO");
    const one = await uploadVideo(worker.accessToken, activity.id, false);
    const two = await uploadVideo(worker.accessToken, activity.id, true);
    const completedAt = two.body.activity.completedAt;

    await review(manager.accessToken, one.body.evidence.id, "APROBADA");
    // Aun falta revisar la otra.
    expect((await prisma.activity.findUniqueOrThrow({ where: { id: activity.id } })).status).toBe("EN_REVISION");
    await review(manager.accessToken, two.body.evidence.id, "APROBADA");
    const done = await prisma.activity.findUniqueOrThrow({ where: { id: activity.id } });
    expect(done.status).toBe("COMPLETADA");
    expect(done.completedAt?.toISOString()).toBe(completedAt);
  });

  it("rechazar la evidencia deja la actividad RECHAZADA; al retomarla el tiempo parado no cuenta", async () => {
    const { manager, worker, activity } = await setup();
    const start = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const finishedAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await setStatus(worker.accessToken, activity.id, "EN_PROGRESO", start);
    const last = await uploadVideo(worker.accessToken, activity.id, true, finishedAt);

    await review(manager.accessToken, last.body.evidence.id, "RECHAZADA");
    expect((await prisma.activity.findUniqueOrThrow({ where: { id: activity.id } })).status).toBe("RECHAZADA");

    // El tecnico la retoma: queda una pausa entre que termino y que volvio.
    const resumedAt = new Date(Date.now() - 60 * 60 * 1000);
    expect((await setStatus(worker.accessToken, activity.id, "EN_PROGRESO", resumedAt)).status).toBe(200);
    const gap = await prisma.activityPause.findFirst({ where: { activityId: activity.id, userId: worker.user.id } });
    expect(gap?.pausedAt.getTime()).toBe(finishedAt.getTime());
    expect(gap?.resumedAt?.getTime()).toBe(resumedAt.getTime());

    // Vuelve a mandar la evidencia: otra vez por revisar.
    const again = await uploadVideo(worker.accessToken, activity.id, true);
    expect(again.body.activity.status).toBe("EN_REVISION");
  });

  it("Terminar sin ninguna evidencia no se puede; con evidencia pendiente queda por revisar", async () => {
    const { worker, activity } = await setup();
    await setStatus(worker.accessToken, activity.id, "EN_PROGRESO");
    const denied = await setStatus(worker.accessToken, activity.id, "COMPLETADA");
    expect(denied.status).toBe(400);
    expect(denied.body.errorCode).toBe("ACTIVITY_MISSING_EVIDENCE");

    await prisma.evidence.create({
      data: { activityId: activity.id, uploadedById: worker.user.id, imageUrl: "https://example.com/x.jpg", status: EvidenceStatus.PENDIENTE },
    });
    const finished = await setStatus(worker.accessToken, activity.id, "COMPLETADA");
    expect(finished.status).toBe(200);
    expect(finished.body.activity.status).toBe("EN_REVISION");
  });

  it("gestion sigue sin poder darla por realizada sin evidencia aprobada", async () => {
    const { manager, activity } = await setup();
    const res = await setStatus(manager.accessToken, activity.id, "COMPLETADA");
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("ACTIVITY_MISSING_APPROVED_EVIDENCE");
  });
});
