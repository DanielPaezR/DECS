import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem, createTestProject } from "../../../tests/factories";

describe("material-requests — envio de varios materiales en una sola solicitud", () => {
  it("crea una linea por material, todas con el mismo proyecto, motivo y batchId", async () => {
    const cable = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 50 });
    const breaker = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 10 });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id, name: "Paraguana 7 E" });

    const res = await request(app)
      .post("/api/material-requests/batch")
      .set(...authHeader(worker.accessToken))
      .send({
        projectId: project.id,
        reason: "Instalacion de tablero",
        items: [
          { itemId: cable.id, quantity: 10 },
          { itemId: breaker.id, quantity: 2 },
          { itemNameFreeText: "PG", quantity: 2 },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.requests).toHaveLength(3);
    const batchIds = new Set(res.body.requests.map((line: { batchId: string }) => line.batchId));
    expect(batchIds.size).toBe(1);
    expect([...batchIds][0]).toBeTruthy();
    for (const line of res.body.requests) {
      expect(line.projectId).toBe(project.id);
      expect(line.reason).toBe("Instalacion de tablero");
      expect(line.status).toBe("PENDIENTE");
    }

    const mine = await request(app).get("/api/material-requests/mine").set(...authHeader(worker.accessToken));
    expect(mine.body.requests).toHaveLength(3);
  });

  it("el motivo es opcional", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });
    const res = await request(app)
      .post("/api/material-requests/batch")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, items: [{ itemNameFreeText: "Cinta", quantity: 1 }] });
    expect(res.status).toBe(201);
    expect(res.body.requests[0].reason).toBe("");
  });

  it("es atomico: si un item no existe no se crea ninguna linea", async () => {
    const cable = await createInventoryItem({ type: InventoryItemType.MATERIAL });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });
    const res = await request(app)
      .post("/api/material-requests/batch")
      .set(...authHeader(worker.accessToken))
      .send({
        projectId: project.id,
        items: [{ itemId: cable.id, quantity: 1 }, { itemId: "no-existe", quantity: 1 }],
      });
    expect(res.status).toBe(404);
    expect(await prisma.materialRequest.count()).toBe(0);
  });

  it("rechaza una lista vacia, una linea sin item ni nombre y un proyecto inexistente", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });
    const post = (body: object) =>
      request(app)
        .post("/api/material-requests/batch")
        .set(...authHeader(worker.accessToken))
        .send(body);

    expect((await post({ projectId: project.id, items: [] })).status).toBe(400);
    expect((await post({ projectId: project.id, items: [{ quantity: 1 }] })).status).toBe(400);
    // El proyecto es obligatorio: sin el no se envia nada.
    expect((await post({ items: [{ itemNameFreeText: "X", quantity: 1 }] })).status).toBe(400);
    expect((await post({ projectId: "no-existe", items: [{ itemNameFreeText: "X", quantity: 1 }] })).status).toBe(404);
    expect(await prisma.materialRequest.count()).toBe(0);
  });
});
