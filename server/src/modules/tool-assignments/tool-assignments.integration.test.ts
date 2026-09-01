import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem, createTestUser } from "../../../tests/factories";

describe("tool-assignments — flujo de transferencia entre trabajadores", () => {
  it("ciclo completo: A pide transferir a B, B aprueba -> asignacion de A se cierra, se crea una nueva para B", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const workerA = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const workerB = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: workerA.user.id });
    const assignmentId = assignRes.body.assignment.id;

    const transferRes = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(workerA.accessToken))
      .send({ toUserId: workerB.user.id });
    expect(transferRes.status).toBe(201);
    const transferRequestId = transferRes.body.request.id;

    const resolveRes = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${transferRequestId}/resolve`)
      .set(...authHeader(workerB.accessToken))
      .send({ approved: true });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.request.status).toBe("APROBADA");

    const oldAssignment = await prisma.toolAssignment.findUnique({ where: { id: assignmentId } });
    expect(oldAssignment?.returnedAt).not.toBeNull();

    const newActiveForB = await prisma.toolAssignment.findFirst({
      where: { itemId: item.id, userId: workerB.user.id, returnedAt: null },
    });
    expect(newActiveForB).not.toBeNull();
  });

  it("quien tiene la herramienta (A) NO puede resolver su propia solicitud saliente — solo quien la recibe", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const workerA = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: workerA.user.id });
    const assignmentId = assignRes.body.assignment.id;

    const transferRes = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(workerA.accessToken))
      .send({ toUserId: workerB.id });
    const transferRequestId = transferRes.body.request.id;

    const res = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${transferRequestId}/resolve`)
      .set(...authHeader(workerA.accessToken))
      .send({ approved: true });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("TOOL_TRANSFER_NOT_YOURS_TO_RESOLVE");
  });

  it("un tercero (C) no puede pedir transferir una herramienta que no tiene a cargo", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: workerA } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const workerC = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: workerA.id });
    const assignmentId = assignRes.body.assignment.id;

    const res = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(workerC.accessToken))
      .send({ toUserId: workerB.id });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("TOOL_NOT_ASSIGNED_TO_YOU");
  });

  it("no se puede pedir una segunda transferencia mientras haya una pendiente", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const workerA = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: workerC } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: workerA.user.id });
    const assignmentId = assignRes.body.assignment.id;

    await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(workerA.accessToken))
      .send({ toUserId: workerB.id });

    const res = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(workerA.accessToken))
      .send({ toUserId: workerC.id });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("TOOL_TRANSFER_REQUEST_ALREADY_PENDING");
  });

  it("B puede rechazar la transferencia: la asignacion original de A sigue activa", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const workerA = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const workerB = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: workerA.user.id });
    const assignmentId = assignRes.body.assignment.id;

    const transferRes = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(workerA.accessToken))
      .send({ toUserId: workerB.user.id });

    const res = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${transferRes.body.request.id}/resolve`)
      .set(...authHeader(workerB.accessToken))
      .send({ approved: false, note: "No la necesito" });
    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe("RECHAZADA");

    const stillA = await prisma.toolAssignment.findUnique({ where: { id: assignmentId } });
    expect(stillA?.returnedAt).toBeNull();
  });
});

describe("tool-assignments — filtro ?active=", () => {
  it("active=false devuelve solo las devueltas, active=true solo las activas", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.id });
    const assignmentId = assignRes.body.assignment.id;

    await request(app)
      .patch(`/api/tool-assignments/${assignmentId}/return`)
      .set(...authHeader(mercaderista.accessToken));

    const activeRes = await request(app)
      .get(`/api/tool-assignments?active=true&userId=${worker.id}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(activeRes.body.assignments).toHaveLength(0);

    const returnedRes = await request(app)
      .get(`/api/tool-assignments?active=false&userId=${worker.id}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(returnedRes.body.assignments).toHaveLength(1);
  });
});
