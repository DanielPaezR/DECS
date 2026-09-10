import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createTestUser } from "../../../tests/factories";

describe("users — /locations incluye a todos los roles que pueden marcar horario (todos menos Gerente)", () => {
  it("el listado incluye Mercaderista/Administrador/Supervisor, no solo Trabajador de Campo, y excluye a Gerente", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: merchandiser } = await createTestUser({ role: Role.MERCADERISTA });
    const { user: supervisor } = await createTestUser({ role: Role.SUPERVISOR });
    const { user: manager } = await createTestUser({ role: Role.GERENTE });

    const res = await request(app).get("/api/users/locations").set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    const ids = res.body.workers.map((w: { id: string }) => w.id);
    expect(ids).toContain(worker.id);
    expect(ids).toContain(merchandiser.id);
    expect(ids).toContain(supervisor.id);
    expect(ids).not.toContain(manager.id);
  });

  it("un usuario inactivo no aparece, sin importar el rol", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: inactiveWorker } = await createTestUser({ role: Role.MERCADERISTA, isActive: false });

    const res = await request(app).get("/api/users/locations").set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    const ids = res.body.workers.map((w: { id: string }) => w.id);
    expect(ids).not.toContain(inactiveWorker.id);
  });
});

describe("users — /:userId/location-history ahora funciona para cualquier rol menos Gerente", () => {
  it("historial de ubicacion de un MERCADERISTA responde 200 (antes daba 404 USER_NOT_FOUND, solo aceptaba Trabajador de Campo)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: merchandiser } = await createTestUser({ role: Role.MERCADERISTA });

    const res = await request(app)
      .get(`/api/users/${merchandiser.id}/location-history`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.history).toEqual([]);
  });

  it("historial de ubicacion de un GERENTE sigue dando 404 USER_NOT_FOUND (Gerente no marca horario, no tiene sentido)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: manager } = await createTestUser({ role: Role.GERENTE });

    const res = await request(app)
      .get(`/api/users/${manager.id}/location-history`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe("USER_NOT_FOUND");
  });
});
