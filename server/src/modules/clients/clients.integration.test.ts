import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

describe("clients — CRUD basico", () => {
  it("crea, lee y actualiza un cliente", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const createRes = await request(app)
      .post("/api/clients")
      .set(...authHeader(admin.accessToken))
      .send({ name: "Cliente Uno", phone: "297-555-1234" });
    expect(createRes.status).toBe(201);
    const clientId = createRes.body.client.id;
    expect(clientId).toBeTruthy();

    const getRes = await request(app)
      .get(`/api/clients/${clientId}`)
      .set(...authHeader(admin.accessToken));
    expect(getRes.status).toBe(200);

    const updateRes = await request(app)
      .patch(`/api/clients/${clientId}`)
      .set(...authHeader(admin.accessToken))
      .send({ notes: "Cliente frecuente" });
    expect(updateRes.status).toBe(200);
  });

  it("GET de un cliente inexistente devuelve 404 CLIENT_NOT_FOUND", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await request(app)
      .get("/api/clients/no-existe")
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe("CLIENT_NOT_FOUND");
  });

  it("actualizar un cliente inexistente devuelve 404 CLIENT_NOT_FOUND", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await request(app)
      .patch("/api/clients/no-existe")
      .set(...authHeader(admin.accessToken))
      .send({ notes: "x" });

    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe("CLIENT_NOT_FOUND");
  });
});

describe("clients — borrado bloqueado por proyectos vinculados", () => {
  it("un cliente CON proyectos vinculados no se puede borrar (409 CLIENT_HAS_PROJECTS)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const client = await prisma.client.create({ data: { name: "Cliente con proyecto", phone: "297-555-0001" } });
    await prisma.project.create({ data: { name: "Proyecto vinculado", createdById: admin.user.id, clientId: client.id } });

    const res = await request(app)
      .delete(`/api/clients/${client.id}`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("CLIENT_HAS_PROJECTS");
  });

  it("un cliente SIN proyectos se borra sin problema", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const client = await prisma.client.create({ data: { name: "Cliente sin proyecto", phone: "297-555-0002" } });

    const res = await request(app)
      .delete(`/api/clients/${client.id}`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(204);
  });
});

describe("clients — feature CLIENTES y rol de SUPERVISOR", () => {
  // A diferencia de FACTURAS, el default de ROLE_FEATURE_DEFAULTS para
  // SUPERVISOR en CLIENTES ya es "true" (permissions.service.ts) -- no hace
  // falta que un GERENTE se lo habilite explicito, a diferencia de MERCADERISTA
  // (default false, y ademas excluido de MANAGERS a nivel de ruta).
  it("un SUPERVISOR puede leer/crear/editar por default, pero NO borrar (solo ADMINISTRADOR/GERENTE)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });

    const listRes = await request(app).get("/api/clients").set(...authHeader(supervisor.accessToken));
    expect(listRes.status).toBe(200);

    const createRes = await request(app)
      .post("/api/clients")
      .set(...authHeader(supervisor.accessToken))
      .send({ name: "Cliente de supervisor", phone: "297-555-9999" });
    expect(createRes.status).toBe(201);
    const clientId = createRes.body.client.id;

    const deleteRes = await request(app)
      .delete(`/api/clients/${clientId}`)
      .set(...authHeader(supervisor.accessToken));
    expect(deleteRes.status).toBe(403);
  });

  it("TRABAJADOR_CAMPO no tiene acceso a ningun endpoint de clientes", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await request(app).get("/api/clients").set(...authHeader(worker.accessToken));
    expect(res.status).toBe(403);
  });

  it("MERCADERISTA no tiene acceso por default (CLIENTES: false, y ademas fuera de MANAGERS)", async () => {
    const merchandiser = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const res = await request(app).get("/api/clients").set(...authHeader(merchandiser.accessToken));
    expect(res.status).toBe(403);
  });
});
