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

describe("vehicles — ownership de tanqueadas e incidentes (solo el dueño o un manager)", () => {
  it("el trabajador asignado a un vehiculo YA NO puede registrar una tanqueada directa -- debe pedirla (ver fuel-requests.integration.test.ts)", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const res = await request(app)
      .post(`/api/vehicles/${vehicle.id}/fuel-logs`)
      .set(...authHeader(worker.accessToken))
      .send({ date: "2026-08-15", cost: 150.5, liters: 40 });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("VEHICLE_NOT_ASSIGNED_TO_YOU");
  });

  it("un trabajador NO puede registrar una tanqueada de un vehiculo asignado a otro", async () => {
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const res = await request(app)
      .post(`/api/vehicles/${vehicle.id}/fuel-logs`)
      .set(...authHeader(outsider.accessToken))
      .send({ date: "2026-08-15", cost: 100 });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("VEHICLE_NOT_ASSIGNED_TO_YOU");
  });

  it("un ADMINISTRADOR (manager) puede registrar/listar tanqueadas de CUALQUIER vehiculo, aunque no sea el suyo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const res = await request(app)
      .post(`/api/vehicles/${vehicle.id}/fuel-logs`)
      .set(...authHeader(admin.accessToken))
      .send({ date: "2026-08-15", cost: 100 });
    expect(res.status).toBe(201);
  });

  it("MERCADERISTA no es manager de vehiculos: no puede tanquear un vehiculo ajeno ni gestionar la flota (crear/editar/borrar)", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const fuelRes = await request(app)
      .post(`/api/vehicles/${vehicle.id}/fuel-logs`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ date: "2026-08-15", cost: 100 });
    expect(fuelRes.status).toBe(403);

    const createRes = await request(app)
      .post("/api/vehicles")
      .set(...authHeader(mercaderista.accessToken))
      .send({ plate: plate(), brand: "Toyota", model: "Hilux", year: 2020 });
    expect(createRes.status).toBe(403);

    const updateRes = await request(app)
      .patch(`/api/vehicles/${vehicle.id}`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ notes: "intento de edicion" });
    expect(updateRes.status).toBe(403);
  });

  it("MERCADERISTA SI puede listar vehiculos (para asignarles herramientas del inventario, ver tool-assignments)", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    await createVehicle();

    const listRes = await request(app).get("/api/vehicles").set(...authHeader(mercaderista.accessToken));
    expect(listRes.status).toBe(200);
  });

  it("reportar un incidente sin ser el dueño rechaza 403 antes de llegar a Cloudinary", async () => {
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(owner.id);

    const res = await request(app)
      .post(`/api/vehicles/${vehicle.id}/incidents`)
      .set(...authHeader(outsider.accessToken))
      .field("type", "DANIO")
      .field("description", "Rayon en la puerta");
    expect(res.status).toBe(403);
  });
});

describe("vehicles — resolucion de incidentes e idempotencia", () => {
  it("resolver un incidente ya resuelto rechaza con 403 VEHICLE_INCIDENT_ALREADY_RESOLVED", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle(worker.user.id);

    const incidentRes = await request(app)
      .post(`/api/vehicles/${vehicle.id}/incidents`)
      .set(...authHeader(worker.accessToken))
      .field("type", "MANTENIMIENTO")
      .field("description", "Cambio de aceite");
    const incidentId = incidentRes.body.incident.id;

    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const firstResolve = await request(app)
      .patch(`/api/vehicles/incidents/${incidentId}/resolve`)
      .set(...authHeader(admin.accessToken))
      .send({ resolutionNote: "listo" });
    expect(firstResolve.status).toBe(200);

    const secondResolve = await request(app)
      .patch(`/api/vehicles/incidents/${incidentId}/resolve`)
      .set(...authHeader(admin.accessToken))
      .send({ resolutionNote: "otra vez" });
    expect(secondResolve.status).toBe(403);
    expect(secondResolve.body.errorCode).toBe("VEHICLE_INCIDENT_ALREADY_RESOLVED");
  });
});

describe("vehicles — borrado bloqueado por historial", () => {
  it("un vehiculo con una tanqueada registrada no se puede borrar (409 VEHICLE_HAS_RECORDS)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const vehicle = await createVehicle();
    await prisma.fuelLog.create({
      data: { vehicleId: vehicle.id, date: new Date(), cost: 100, recordedById: admin.user.id },
    });

    const res = await request(app).delete(`/api/vehicles/${vehicle.id}`).set(...authHeader(admin.accessToken));
    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("VEHICLE_HAS_RECORDS");
  });

  it("un vehiculo sin historial se borra sin problema", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const vehicle = await createVehicle();

    const res = await request(app).delete(`/api/vehicles/${vehicle.id}`).set(...authHeader(admin.accessToken));
    expect(res.status).toBe(204);
  });
});
