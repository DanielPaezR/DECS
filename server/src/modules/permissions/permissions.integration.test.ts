import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createTestUser } from "../../../tests/factories";

describe("permissions — /permissions/:userId es exclusivo de GERENTE", () => {
  it("ADMINISTRADOR recibe 403 en GET /permissions/:userId (ni siquiera ADMINISTRADOR puede)", async () => {
    const actor = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: target } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const res = await request(app).get(`/api/permissions/${target.id}`).set(...authHeader(actor.accessToken));
    expect(res.status).toBe(403);
  });

  it("ADMINISTRADOR recibe 403 en PATCH /permissions/:userId", async () => {
    const actor = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: target } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .patch(`/api/permissions/${target.id}`)
      .set(...authHeader(actor.accessToken))
      .send({ feature: "PROYECTOS", granted: false });
    expect(res.status).toBe(403);
  });

  it("GERENTE SI puede leer y actualizar permisos de otro usuario", async () => {
    const actor = await createAndLoginUser(app, { role: Role.GERENTE });
    const { user: target } = await createTestUser({ role: Role.SUPERVISOR });

    const getRes = await request(app).get(`/api/permissions/${target.id}`).set(...authHeader(actor.accessToken));
    expect(getRes.status).toBe(200);

    const patchRes = await request(app)
      .patch(`/api/permissions/${target.id}`)
      .set(...authHeader(actor.accessToken))
      .send({ feature: "FACTURAS", granted: true });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.permissions.FACTURAS).toBe(true);
  });

  it("GET /permissions/mine esta abierto a cualquier autenticado (autoservicio)", async () => {
    const actor = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app).get("/api/permissions/mine").set(...authHeader(actor.accessToken));
    expect(res.status).toBe(200);
  });
});
