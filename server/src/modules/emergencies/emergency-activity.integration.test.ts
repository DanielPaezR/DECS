import { ActivityStatus, EmergencyStatus, Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

vi.mock("../../utils/push", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/push")>();
  return { ...actual, sendPushToUser: vi.fn().mockResolvedValue(undefined), notifyRoles: vi.fn().mockResolvedValue(undefined) };
});

describe("emergencias como actividad del tecnico", () => {
  it("asignar crea la actividad; iniciarla la pone En progreso; aprobada la evidencia queda Resuelta", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const created = await request(app)
      .post("/api/emergencies")
      .set(...authHeader(admin.accessToken))
      .send({ title: "Sin luz", description: "Se fue la luz en la cocina", locationMapsUrl: "https://www.google.com/maps?q=12.5,-70.0" });
    const emergencyId = created.body.emergency.id;

    const assigned = await request(app)
      .post(`/api/emergencies/${emergencyId}/assignments`)
      .set(...authHeader(admin.accessToken))
      .send({ userId: worker.user.id });
    expect(assigned.status).toBe(201);

    const emergency = await prisma.emergency.findUniqueOrThrow({
      where: { id: emergencyId },
      include: { activity: { include: { project: true, assignments: true } } },
    });
    expect(emergency.activity?.title).toBe("Emergencia: Sin luz");
    expect(emergency.activity?.project.name).toBe("Emergencias");
    expect(emergency.activity?.assignments.map((a) => a.userId)).toEqual([worker.user.id]);
    const activityId = emergency.activityId as string;

    const mine = await request(app).get("/api/emergencies/mine").set(...authHeader(worker.accessToken));
    expect(mine.body.emergencies[0].activity.id).toBe(activityId);
    expect(mine.body.emergencies[0].activity.project.name).toBe("Emergencias");

    const started = await request(app)
      .patch(`/api/activities/${activityId}/status`)
      .set(...authHeader(worker.accessToken))
      .send({ status: ActivityStatus.EN_PROGRESO });
    expect(started.status).toBe(200);
    expect((await prisma.emergency.findUniqueOrThrow({ where: { id: emergencyId } })).status).toBe(
      EmergencyStatus.EN_PROGRESO,
    );

    const evidence = await prisma.evidence.create({
      data: { activityId, uploadedById: worker.user.id, imageUrl: "https://example.com/evidencia.jpg" },
    });
    await request(app)
      .patch(`/api/activities/${activityId}/status`)
      .set(...authHeader(worker.accessToken))
      .send({ status: ActivityStatus.COMPLETADA });
    expect((await prisma.activity.findUniqueOrThrow({ where: { id: activityId } })).status).toBe(ActivityStatus.EN_REVISION);

    const reviewed = await request(app)
      .patch(`/api/evidences/${evidence.id}/review`)
      .set(...authHeader(admin.accessToken))
      .send({ status: "APROBADA" });
    expect(reviewed.status).toBe(200);
    const resolved = await prisma.emergency.findUniqueOrThrow({ where: { id: emergencyId } });
    expect(resolved.status).toBe(EmergencyStatus.RESUELTA);
    expect(resolved.resolvedAt).not.toBeNull();
  });

  it("emergencias ya asignadas sin actividad la reciben al listarlas; borrar una sin empezar borra su actividad", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const old = await prisma.emergency.create({
      data: {
        title: "Vieja",
        description: "Asignada antes del cambio",
        status: EmergencyStatus.EN_PROGRESO,
        reportedById: admin.user.id,
        assignments: { create: { userId: worker.user.id } },
      },
    });

    const mine = await request(app).get("/api/emergencies/mine").set(...authHeader(worker.accessToken));
    const activityId = mine.body.emergencies.find((e: { id: string }) => e.id === old.id).activity.id;
    expect(activityId).toBeTruthy();

    const removed = await request(app).delete(`/api/emergencies/${old.id}`).set(...authHeader(admin.accessToken));
    expect(removed.status).toBe(204);
    expect(await prisma.activity.findUnique({ where: { id: activityId } })).toBeNull();
  });
});
