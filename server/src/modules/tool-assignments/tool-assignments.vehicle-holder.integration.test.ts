import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem, createTestUser } from "../../../tests/factories";

function plate() {
  return `TEST-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

async function createVehicle(assignedToId?: string) {
  return prisma.vehicle.create({
    data: { plate: plate(), brand: "Toyota", model: "Hilux", year: 2020, assignedToId },
  });
}

describe("tool-assignments — la Ban como holder (asignacion directa a un vehiculo)", () => {
  it("gestion de inventario puede asignar una herramienta directo a un vehiculo (sin trabajador de por medio)", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const vehicle = await createVehicle();

    const res = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, vehicleId: vehicle.id });

    expect(res.status).toBe(201);
    expect(res.body.assignment.vehicleId).toBe(vehicle.id);
    expect(res.body.assignment.userId).toBeNull();
    expect(res.body.assignment.vehicle.plate).toBe(vehicle.plate);
  });

  it("rechaza userId Y vehicleId juntos, o ninguno de los dos", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle();

    const both = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.id, vehicleId: vehicle.id });
    expect(both.status).toBe(400);

    const neither = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id });
    expect(neither.status).toBe(400);
  });
});

describe("tool-assignments — transferencia DESDE una Ban (quien puede pedirla)", () => {
  it("el trabajador asignado a la Ban puede pedir transferir algo de ella hacia si mismo", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, vehicleId: vehicle.id });
    const assignmentId = assignRes.body.assignment.id;
    await prisma.toolAssignment.updateMany({ where: { id: assignmentId }, data: { pendingAcceptance: false } }); // ya aceptada por el tecnico

    const res = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toUserId: worker.user.id });

    expect(res.status).toBe(201);
    expect(res.body.request.fromVehicleId).toBe(vehicle.id);
    expect(res.body.request.toUserId).toBe(worker.user.id);
  });

  it("un trabajador SIN esa Ban a cargo no puede pedir transferencias desde ella", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, vehicleId: vehicle.id });
    const assignmentId = assignRes.body.assignment.id;
    await prisma.toolAssignment.updateMany({ where: { id: assignmentId }, data: { pendingAcceptance: false } }); // ya aceptada por el tecnico

    const res = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(outsider.accessToken))
      .send({ toUserId: outsider.user.id });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("TOOL_NOT_ASSIGNED_TO_YOU");
  });

  it("MERCADERISTA (gestion de inventario) SI puede pedir una transferencia desde cualquier Ban", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, vehicleId: vehicle.id });
    const assignmentId = assignRes.body.assignment.id;
    await prisma.toolAssignment.updateMany({ where: { id: assignmentId }, data: { pendingAcceptance: false } }); // ya aceptada por el tecnico

    const res = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: worker.id });
    expect(res.status).toBe(201);
  });
});

describe("tool-assignments — transferencia HACIA una Ban (quien la aprueba)", () => {
  it("el trabajador asignado a la Ban destino aprueba, y la herramienta queda cargada en el vehiculo", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicleOwner = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(vehicleOwner.user.id);

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.user.id });
    const assignmentId = assignRes.body.assignment.id;
    await prisma.toolAssignment.updateMany({ where: { id: assignmentId }, data: { pendingAcceptance: false } }); // ya aceptada por el tecnico

    const transferRes = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toVehicleId: vehicle.id });
    expect(transferRes.status).toBe(201);

    const resolveRes = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${transferRes.body.request.id}/resolve`)
      .set(...authHeader(vehicleOwner.accessToken))
      .send({ approved: true });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.request.status).toBe("APROBADA");

    const newActive = await prisma.toolAssignment.findFirst({
      where: { itemId: item.id, vehicleId: vehicle.id, returnedAt: null },
    });
    expect(newActive).not.toBeNull();

    const oldAssignment = await prisma.toolAssignment.findUnique({ where: { id: assignmentId } });
    expect(oldAssignment?.returnedAt).not.toBeNull();
  });

  it("un trabajador SIN esa Ban a cargo no puede aprobar una transferencia dirigida a ella", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: vehicleOwner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(vehicleOwner.id);

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.user.id });
    const assignmentId = assignRes.body.assignment.id;
    await prisma.toolAssignment.updateMany({ where: { id: assignmentId }, data: { pendingAcceptance: false } }); // ya aceptada por el tecnico

    const transferRes = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toVehicleId: vehicle.id });

    const res = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${transferRes.body.request.id}/resolve`)
      .set(...authHeader(outsider.accessToken))
      .send({ approved: true });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("TOOL_TRANSFER_NOT_YOURS_TO_RESOLVE");
  });

  it("una Ban SIN trabajador asignado: la aprueba gestion de inventario (fallback)", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle();

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.user.id });
    const assignmentId = assignRes.body.assignment.id;
    await prisma.toolAssignment.updateMany({ where: { id: assignmentId }, data: { pendingAcceptance: false } }); // ya aceptada por el tecnico

    const transferRes = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toVehicleId: vehicle.id });

    const res = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${transferRes.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ approved: true });
    expect(res.status).toBe(200);
  });

  it("pedir transferir a la MISMA Ban donde ya esta se rechaza", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const assignRes = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, vehicleId: vehicle.id });
    const assignmentId = assignRes.body.assignment.id;
    await prisma.toolAssignment.updateMany({ where: { id: assignmentId }, data: { pendingAcceptance: false } }); // ya aceptada por el tecnico

    const res = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toVehicleId: vehicle.id });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("TOOL_TRANSFER_TARGET_SAME_USER");
  });
});

describe("tool-assignments — GET /vehicle-mine (que hay cargado en mi Ban)", () => {
  it("el trabajador asignado ve lo que esta cargado en SU vehiculo", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const assigned = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, vehicleId: vehicle.id });

    // Pendiente de aceptar: todavia no sale en su Ban.
    const before = await request(app)
      .get(`/api/tool-assignments/vehicle-mine?vehicleId=${vehicle.id}`)
      .set(...authHeader(worker.accessToken));
    expect(before.body.assignments).toHaveLength(0);
    await request(app)
      .patch(`/api/tool-assignments/${assigned.body.assignment.id}/accept`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });

    const res = await request(app)
      .get(`/api/tool-assignments/vehicle-mine?vehicleId=${vehicle.id}`)
      .set(...authHeader(worker.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.assignments).toHaveLength(1);
    expect(res.body.assignments[0].item.id).toBe(item.id);
  });

  it("un trabajador SIN esa Ban a cargo no puede consultarla", async () => {
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const res = await request(app)
      .get(`/api/tool-assignments/vehicle-mine?vehicleId=${vehicle.id}`)
      .set(...authHeader(outsider.accessToken));
    expect(res.status).toBe(403);
  });
});

describe("tool-assignments — GET ?itemId= (historial completo de UN producto, cualquier holder)", () => {
  it("trae el historial cronologico de una herramienta a traves de personas y vehiculos", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const firstAssign = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.user.id });
    await prisma.toolAssignment.updateMany({ where: { id: firstAssign.body.assignment.id }, data: { pendingAcceptance: false } });

    const transferRes = await request(app)
      .post(`/api/tool-assignments/${firstAssign.body.assignment.id}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toVehicleId: vehicle.id });
    await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${transferRes.body.request.id}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });

    const res = await request(app)
      .get(`/api/tool-assignments?itemId=${item.id}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.assignments).toHaveLength(2);
    const holders = res.body.assignments.map((a: { userId: string | null; vehicleId: string | null }) => ({
      userId: a.userId,
      vehicleId: a.vehicleId,
    }));
    expect(holders).toContainEqual({ userId: worker.user.id, vehicleId: null });
    expect(holders).toContainEqual({ userId: null, vehicleId: vehicle.id });
  });
});

describe("tool-assignments — enviar herramientas desde la Ban (a otra Ban o al Deposito)", () => {
  async function toolInVan() {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);
    const assigned = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, vehicleId: vehicle.id });
    await prisma.toolAssignment.updateMany({ where: { id: assigned.body.assignment.id }, data: { pendingAcceptance: false } });
    return { item, mercaderista, worker, vehicle, assignmentId: assigned.body.assignment.id as string };
  }

  it("a la Ban de otro tecnico: la acepta el tecnico de esa Ban y queda en ella", async () => {
    const { worker, assignmentId } = await toolInVan();
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const otherVan = await createVehicle(other.user.id);

    const sent = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toVehicleId: otherVan.id });
    expect(sent.status).toBe(201);

    const accepted = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${sent.body.request.id}/resolve`)
      .set(...authHeader(other.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    const active = await prisma.toolAssignment.findFirst({ where: { returnedAt: null, vehicleId: otherVan.id } });
    expect(active).not.toBeNull();
  });

  it("al Deposito: solo inventario la acepta, y la herramienta queda libre para asignarse de nuevo", async () => {
    const { item, mercaderista, worker, assignmentId } = await toolInVan();

    const sent = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toDeposit: true });
    expect(sent.status).toBe(201);
    expect(sent.body.request.toUserId).toBeNull();
    expect(sent.body.request.toVehicleId).toBeNull();

    const queue = await request(app)
      .get("/api/tool-assignments/transfer-requests/deposit")
      .set(...authHeader(mercaderista.accessToken));
    expect(queue.body.requests.map((r: { id: string }) => r.id)).toContain(sent.body.request.id);
    expect(
      (await request(app).get("/api/tool-assignments/transfer-requests/deposit").set(...authHeader(worker.accessToken))).status,
    ).toBe(403);

    const byWorker = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${sent.body.request.id}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(byWorker.status).toBe(403);

    const accepted = await request(app)
      .patch(`/api/tool-assignments/transfer-requests/${sent.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    expect(await prisma.toolAssignment.count({ where: { itemId: item.id, returnedAt: null } })).toBe(0);

    // Libre: se puede volver a entregar.
    const again = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.user.id });
    expect(again.status).toBe(201);
  });

  it("rechaza dos destinos a la vez", async () => {
    const { worker, assignmentId } = await toolInVan();
    const res = await request(app)
      .post(`/api/tool-assignments/${assignmentId}/transfer-requests`)
      .set(...authHeader(worker.accessToken))
      .send({ toDeposit: true, toUserId: worker.user.id });
    expect(res.status).toBe(400);
  });
});
