import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject } from "../../../tests/factories";

async function createMessage(projectId: string, senderId: string, content: string) {
  return prisma.chatMessage.create({ data: { projectId, senderId, content } });
}

describe("chat — acceso al historial de un proyecto (mismo criterio que canAccessProject)", () => {
  it("ADMINISTRADOR/GERENTE/SUPERVISOR pueden leer el historial de cualquier proyecto", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const project = await createTestProject({ createdById: admin.user.id });
    await createMessage(project.id, admin.user.id, "Hola equipo");

    const res = await request(app)
      .get(`/api/projects/${project.id}/messages`)
      .set(...authHeader(supervisor.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(1);
  });

  it("un TRABAJADOR_CAMPO con actividad asignada en el proyecto SI puede leer el historial", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: admin.user.id });
    await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    await createMessage(project.id, admin.user.id, "Hola trabajador");

    const res = await request(app)
      .get(`/api/projects/${project.id}/messages`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(1);
  });

  it("un TRABAJADOR_CAMPO SIN actividad asignada recibe 404 (no 403 -- misma mascara de existencia que projects.service.ts)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: admin.user.id });

    const res = await request(app)
      .get(`/api/projects/${project.id}/messages`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe("PROJECT_NOT_FOUND");
  });

  it("un proyecto inexistente tambien devuelve 404 PROJECT_NOT_FOUND para un manager", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await request(app)
      .get("/api/projects/no-existe/messages")
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe("PROJECT_NOT_FOUND");
  });
});

describe("chat — orden e historial paginado", () => {
  it("los mensajes se devuelven en orden cronologico ascendente (mas viejo primero)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });

    const first = await createMessage(project.id, admin.user.id, "Primero");
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await createMessage(project.id, admin.user.id, "Segundo");

    const res = await request(app)
      .get(`/api/projects/${project.id}/messages`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.messages.map((m: { id: string }) => m.id)).toEqual([first.id, second.id]);
  });

  it("respeta el limite pedido via query", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });
    await createMessage(project.id, admin.user.id, "uno");
    await createMessage(project.id, admin.user.id, "dos");
    await createMessage(project.id, admin.user.id, "tres");

    const res = await request(app)
      .get(`/api/projects/${project.id}/messages`)
      .query({ limit: 2 })
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(2);
  });
});
