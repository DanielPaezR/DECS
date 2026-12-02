import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestUser } from "../../../tests/factories";

function plate() {
  return `TEST-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

async function createVehicle(assignedToId?: string) {
  return prisma.vehicle.create({
    data: { plate: plate(), brand: "Toyota", model: "Hilux", year: 2020, assignedToId },
  });
}

describe("fuel-requests — quien puede pedir una tanqueada", () => {
  it("el trabajador asignado al vehiculo puede pedir una tanqueada de SU vehiculo", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const res = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id, note: "Casi en reserva" });

    expect(res.status).toBe(201);
    expect(res.body.request.status).toBe("PENDIENTE");
    expect(res.body.request.vehicle.id).toBe(vehicle.id);
    expect(res.body.request.requestedBy.id).toBe(worker.user.id);
    expect(res.body.request.fuelLog).toBeNull();
  });

  it("un trabajador NO puede pedir tanqueada de un vehiculo asignado a otro", async () => {
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const res = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(outsider.accessToken))
      .send({ vehicleId: vehicle.id });

    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("VEHICLE_NOT_ASSIGNED_TO_YOU");
  });

  it("un ADMINISTRADOR (gestion de flota) puede pedir tanqueada de cualquier vehiculo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const res = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(admin.accessToken))
      .send({ vehicleId: vehicle.id });

    expect(res.status).toBe(201);
  });

  it("no se puede pedir una segunda tanqueada mientras la primera sigue pendiente", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const first = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id });
    expect(second.status).toBe(409);
    expect(second.body.errorCode).toBe("FUEL_REQUEST_ALREADY_PENDING");
  });
});

describe("fuel-requests — cola de resolucion (Mercaderista/Administrador/Gerente)", () => {
  it("un SUPERVISOR (gestion de flota, pero no INVENTORY_ROLES) NO puede ver ni resolver la cola", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);
    const created = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id });

    const listRes = await request(app).get("/api/fuel-requests").set(...authHeader(supervisor.accessToken));
    expect(listRes.status).toBe(403);

    const resolveRes = await request(app)
      .patch(`/api/fuel-requests/${created.body.request.id}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({ status: "RECHAZADA" });
    expect(resolveRes.status).toBe(403);
  });

  it("MERCADERISTA completa la solicitud cargando los datos reales -- crea el FuelLog y notifica al trabajador", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);
    const created = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id });

    const res = await request(app)
      .patch(`/api/fuel-requests/${created.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "COMPLETADA", date: "2026-09-20", cost: 175.3, liters: 42, odometerReading: 51000 });

    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe("COMPLETADA");
    expect(res.body.request.resolvedBy.id).toBe(mercaderista.user.id);
    expect(res.body.request.fuelLog).not.toBeNull();
    expect(res.body.request.fuelLog.cost).toBe("175.3");

    const fuelLogs = await prisma.fuelLog.findMany({ where: { vehicleId: vehicle.id } });
    expect(fuelLogs).toHaveLength(1);
    expect(fuelLogs[0].recordedById).toBe(mercaderista.user.id);
  });

  it("MERCADERISTA rechaza la solicitud -- no crea ningun FuelLog", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);
    const created = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id });

    const res = await request(app)
      .patch(`/api/fuel-requests/${created.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "RECHAZADA", resolutionNote: "Todavia tiene mas de medio tanque" });

    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe("RECHAZADA");
    expect(res.body.request.fuelLog).toBeNull();

    const fuelLogs = await prisma.fuelLog.findMany({ where: { vehicleId: vehicle.id } });
    expect(fuelLogs).toHaveLength(0);
  });

  it("una solicitud ya resuelta no se puede resolver de nuevo", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);
    const created = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id });

    await request(app)
      .patch(`/api/fuel-requests/${created.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "RECHAZADA" });

    const second = await request(app)
      .patch(`/api/fuel-requests/${created.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "RECHAZADA" });
    expect(second.status).toBe(403);
    expect(second.body.errorCode).toBe("FUEL_REQUEST_ALREADY_RESOLVED");
  });
});

describe("fuel-requests — /mine (historial propio)", () => {
  it("un trabajador solo ve sus propias solicitudes, no las de otros", async () => {
    const workerA = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const workerB = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicleA = await createVehicle(workerA.user.id);
    const vehicleB = await createVehicle(workerB.user.id);

    await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(workerA.accessToken))
      .send({ vehicleId: vehicleA.id });
    await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(workerB.accessToken))
      .send({ vehicleId: vehicleB.id });

    const res = await request(app).get("/api/fuel-requests/mine").set(...authHeader(workerA.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.requests).toHaveLength(1);
    expect(res.body.requests[0].vehicle.id).toBe(vehicleA.id);
  });
});

describe("fuel-requests — filtro por dia de la tanqueada", () => {
  it("con ?date= trae las tanqueadas de ese dia (o, si no se tanqueo, las pedidas ese dia)", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await prisma.vehicle.create({
      data: { plate: `FUEL-${Date.now() % 100000}`, brand: "Toyota", model: "Hiace", year: 2021, assignedToId: worker.user.id },
    });
    const filled = await prisma.fuelLog.create({
      data: { vehicleId: vehicle.id, date: new Date("2026-11-20T00:00:00.000Z"), cost: 50, recordedById: mercaderista.user.id },
    });
    const done = await prisma.fuelRequest.create({
      data: { vehicleId: vehicle.id, requestedById: worker.user.id, status: "COMPLETADA", fuelLogId: filled.id, requestedAt: new Date("2026-11-19T15:00:00.000Z") },
    });
    const pending = await prisma.fuelRequest.create({
      data: { vehicleId: vehicle.id, requestedById: worker.user.id, requestedAt: new Date("2026-11-20T15:00:00.000Z") },
    });
    await prisma.fuelRequest.create({
      data: { vehicleId: vehicle.id, requestedById: worker.user.id, requestedAt: new Date("2026-11-21T15:00:00.000Z") },
    });

    const res = await request(app).get("/api/fuel-requests?date=2026-11-20").set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.requests.map((r: { id: string }) => r.id).sort()).toEqual([done.id, pending.id].sort());
  });
});
