import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import {
  authHeader,
  createAndLoginUser,
  createInventoryItem,
  createTestActivity,
  createTestProject,
} from "../../../tests/factories";

// Nunca se sube nada a Cloudinary en tests: URLs de ejemplo.
const uploadImageMock = vi.fn().mockResolvedValue({
  url: "https://res.cloudinary.com/test-cloud/image/upload/fake.jpg",
  publicId: "decs/test/fake",
});
vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: (...args: Parameters<typeof actual.uploadImage>) => uploadImageMock(...args),
    deleteImage: vi.fn().mockResolvedValue(undefined),
  };
});
vi.mock("../../utils/push", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/push")>();
  return { ...actual, sendPushToUser: vi.fn().mockResolvedValue(undefined), notifyRoles: vi.fn().mockResolvedValue(undefined) };
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function setup() {
  const gerente = await createAndLoginUser(app, { role: Role.GERENTE });
  const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
  const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
  const project = await createTestProject({ createdById: gerente.user.id });
  const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
  return { gerente, supervisor, worker, project, activity };
}

describe("gestion ayuda al tecnico en su actividad", () => {
  it("Gerente sube evidencia y marca la ultima; un Supervisor no asignado no puede", async () => {
    const { gerente, supervisor, activity } = await setup();

    const denied = await request(app)
      .post(`/api/activities/${activity.id}/evidences`)
      .set(...authHeader(supervisor.accessToken))
      .field("description", "Tablero listo")
      .attach("image", PNG, { filename: "e.png", contentType: "image/png" });
    expect(denied.status).toBe(403);

    const finishedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const res = await request(app)
      .post(`/api/activities/${activity.id}/evidences`)
      .set(...authHeader(gerente.accessToken))
      .field("description", "Tablero listo")
      .field("finish", "true")
      .field("finishedAt", finishedAt)
      .attach("image", PNG, { filename: "e.png", contentType: "image/png" });
    expect(res.status).toBe(201);

    const evidence = await prisma.evidence.findFirstOrThrow({ where: { activityId: activity.id } });
    expect(evidence.uploadedById).toBe(gerente.user.id);
    const updated = await prisma.activity.findUniqueOrThrow({ where: { id: activity.id } });
    expect(updated.status).toBe("EN_REVISION");
    expect(updated.completedAt?.toISOString()).toBe(finishedAt);
  });

  it("Gerente carga material del tecnico: sale del stock del tecnico y queda quien lo cargo", async () => {
    const { gerente, supervisor, worker, project, activity } = await setup();
    const cable = await createInventoryItem({ name: "Cable de prueba", type: InventoryItemType.MATERIAL });
    await prisma.userMaterialStock.create({ data: { userId: worker.user.id, itemId: cable.id, quantity: 10 } });

    const stock = await request(app)
      .get("/api/stock/mine")
      .query({ userId: worker.user.id })
      .set(...authHeader(gerente.accessToken));
    expect(stock.body.personal[0].quantity).toBe(10);

    const body = { projectId: project.id, activityId: activity.id, itemId: cable.id, quantity: 4, source: "PERSONAL", forUserId: worker.user.id };
    const denied = await request(app).post("/api/stock/usages").set(...authHeader(supervisor.accessToken)).send(body);
    expect(denied.status).toBe(403);

    const res = await request(app).post("/api/stock/usages").set(...authHeader(gerente.accessToken)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.usage.usedBy.id).toBe(worker.user.id);
    expect(res.body.usage.recordedBy.id).toBe(gerente.user.id);
    const left = await prisma.userMaterialStock.findFirstOrThrow({ where: { userId: worker.user.id, itemId: cable.id } });
    expect(left.quantity).toBe(6);

    // El tecnico lo ve en su lista.
    const mine = await request(app)
      .get("/api/stock/usages")
      .query({ activityId: activity.id })
      .set(...authHeader(worker.accessToken));
    expect(mine.body.usages).toHaveLength(1);
  });

  it("completar tanqueada con foto de factura; sale en movimientos como Gasolina", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await prisma.vehicle.create({
      data: { plate: `A-${Date.now()}`, brand: "Hyundai", model: "H1", year: 2010, assignedToId: worker.user.id },
    });
    const created = await request(app)
      .post("/api/fuel-requests")
      .set(...authHeader(worker.accessToken))
      .send({ vehicleId: vehicle.id, note: "Casi en reserva" });

    uploadImageMock.mockClear();
    const resolved = await request(app)
      .patch(`/api/fuel-requests/${created.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .field("status", "COMPLETADA")
      .field("date", "2026-12-24")
      .field("cost", "45.50")
      .attach("invoice", PNG, { filename: "factura.png", contentType: "image/png" });
    expect(resolved.status).toBe(200);
    expect(uploadImageMock).toHaveBeenCalledWith(expect.any(Buffer), { folder: "decs/fuel-invoices" });
    expect(resolved.body.request.fuelLog.invoicePhotoUrl).toContain("fake.jpg");

    const movements = await request(app)
      .get("/api/stock/movements")
      .query({ type: "GASOLINA" })
      .set(...authHeader(mercaderista.accessToken));
    expect(movements.status).toBe(200);
    const row = movements.body.movements.find((m: { id: string }) => m.id === `gasolina-${resolved.body.request.fuelLog.id}`);
    expect(row).toMatchObject({ type: "GASOLINA", note: "Costo: AWG 45.50" });
    expect(row.invoicePhotoUrl).toContain("fake.jpg");
    expect(row.to).toContain(vehicle.plate);
  });
});
