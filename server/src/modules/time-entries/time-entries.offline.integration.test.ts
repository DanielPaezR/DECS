import { InventoryItemType, PunchType, Role } from "@prisma/client";
import { randomUUID } from "crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { arubaDateKey } from "../../utils/geo";
import {
  authHeader,
  DEFAULT_PASSWORD,
  createAndLoginUser,
  createInventoryItem,
  createTestActivity,
  createTestProject,
} from "../../../tests/factories";

// Nunca se sube nada real a Cloudinary ni se manda un push en tests.
vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: vi.fn().mockResolvedValue({
      url: "https://res.cloudinary.com/test-cloud/image/upload/fake.jpg",
      publicId: "decs/punch-photos/fake",
    }),
  };
});
vi.mock("../../utils/push", () => ({
  sendPushToUser: vi.fn().mockResolvedValue(undefined),
  notifyInventoryRoles: vi.fn().mockResolvedValue(undefined),
  notifyRoles: vi.fn().mockResolvedValue(undefined),
}));

const HOUR = 60 * 60 * 1000;

// Las pruebas de marcaciones usan SIEMPRE el dia de ayer (hora de Aruba) con
// horas fijas: con horas relativas a "ahora", una prueba que corre entre las
// 00:00 y las 04:00 de Aruba (04:00-08:00 UTC, cuando corre el CI) cruzaria
// la medianoche y la secuencia de entrada/almuerzo/salida dejaria de ser del
// mismo dia.
const YESTERDAY = arubaDateKey(new Date(Date.now() - 24 * HOUR));
function yesterdayAt(time: string): Date {
  return new Date(`${YESTERDAY}T${time}:00-04:00`);
}

function offlineEntrada(token: string, occurredAt: Date, clientEventId: string) {
  return request(app)
    .post("/api/time-entries")
    .set(...authHeader(token))
    .field("type", "ENTRADA")
    .field("occurredAt", occurredAt.toISOString())
    .field("clientEventId", clientEventId)
    .attach("photo", Buffer.from("fake-image-bytes"), { filename: "entrada.jpg", contentType: "image/jpeg" });
}

function offlinePunch(token: string, type: string, occurredAt: Date, clientEventId = randomUUID()) {
  const req = request(app)
    .post("/api/time-entries")
    .set(...authHeader(token));
  if (type === "SALIDA") {
    // La salida tambien lleva foto (igual que la entrada).
    return req
      .field("type", type)
      .field("occurredAt", occurredAt.toISOString())
      .field("clientEventId", clientEventId)
      .attach("photo", Buffer.from("fake-image-bytes"), { filename: "salida.jpg", contentType: "image/jpeg" });
  }
  return req.send({ type, occurredAt: occurredAt.toISOString(), clientEventId });
}

describe("marcaciones guardadas sin conexion", () => {
  it("una jornada entera hecha sin conexion se envia en orden y conserva las horas reales", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const entradaAt = yesterdayAt("08:00");
    const lunchStart = yesterdayAt("12:00");
    const lunchEnd = yesterdayAt("12:45");
    const salidaAt = yesterdayAt("17:00");

    const results = [
      await offlineEntrada(worker.accessToken, entradaAt, randomUUID()),
      await offlinePunch(worker.accessToken, "ALMUERZO_INICIO", lunchStart),
      await offlinePunch(worker.accessToken, "ALMUERZO_FIN", lunchEnd),
      await offlinePunch(worker.accessToken, "SALIDA", salidaAt),
    ];
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);

    const stored = await prisma.timeEntry.findMany({ where: { userId: worker.user.id }, orderBy: { timestamp: "asc" } });
    expect(stored.map((entry) => entry.type)).toEqual([
      PunchType.ENTRADA,
      PunchType.ALMUERZO_INICIO,
      PunchType.ALMUERZO_FIN,
      PunchType.SALIDA,
    ]);
    expect(stored[0].timestamp.toISOString()).toBe(entradaAt.toISOString());
    expect(stored[3].timestamp.toISOString()).toBe(salidaAt.toISOString());
    expect(stored.every((entry) => entry.recordedOffline)).toBe(true);
  });

  it("reenviar la misma marcacion (se perdio la respuesta) no la duplica", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const eventId = randomUUID();
    const at = yesterdayAt("08:00");

    const first = await offlineEntrada(worker.accessToken, at, eventId);
    const second = await offlineEntrada(worker.accessToken, at, eventId);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.timeEntry.id).toBe(first.body.timeEntry.id);
    expect(await prisma.timeEntry.count({ where: { userId: worker.user.id } })).toBe(1);
  });

  it("una marcacion normal (sin hora del celular) no se marca como sin conexion", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(worker.accessToken))
      .field("type", "ENTRADA")
      .attach("photo", Buffer.from("x"), { filename: "e.jpg", contentType: "image/jpeg" });
    expect(res.status).toBe(201);
    expect(res.body.timeEntry.recordedOffline).toBe(false);
  });

  it("rechaza horas en el futuro y marcaciones de hace mas de 7 dias", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const future = await offlineEntrada(worker.accessToken, new Date(Date.now() + HOUR), randomUUID());
    expect(future.status).toBe(400);
    expect(future.body.errorCode).toBe("PUNCH_IN_FUTURE");

    const old = await offlineEntrada(worker.accessToken, new Date(Date.now() - 8 * 24 * HOUR), randomUUID());
    expect(old.status).toBe(400);
    expect(old.body.errorCode).toBe("PUNCH_TOO_OLD");
    expect(await prisma.timeEntry.count()).toBe(0);
  });

  it("valida la secuencia con la hora real: una SALIDA sin entrada previa se rechaza, y no se acepta antes de otra ya registrada", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const noEntry = await offlinePunch(worker.accessToken, "SALIDA", yesterdayAt("10:00"));
    expect(noEntry.status).toBe(409);
    expect(noEntry.body.errorCode).toBe("NO_OPEN_ENTRY");

    await offlineEntrada(worker.accessToken, yesterdayAt("08:00"), randomUUID());
    await offlinePunch(worker.accessToken, "SALIDA", yesterdayAt("17:00"));
    // Llega tarde un almuerzo hecho ENTRE la entrada y la salida: ya hay una marcacion posterior.
    const outOfOrder = await offlinePunch(worker.accessToken, "ALMUERZO_INICIO", yesterdayAt("12:00"));
    expect(outOfOrder.status).toBe(409);
    expect(outOfOrder.body.errorCode).toBe("PUNCH_OUT_OF_ORDER");
  });
});

describe("material usado y solicitudes guardadas sin conexion", () => {
  it("registrar material usado dos veces con el mismo id solo lo descuenta una vez", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const cable = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 100 });
    const project = await createTestProject({ createdById: admin.user.id });
    await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    await prisma.userMaterialStock.create({ data: { userId: worker.user.id, itemId: cable.id, quantity: 20 } });

    const body = { projectId: project.id, itemId: cable.id, quantity: 6, source: "PERSONAL", clientEventId: randomUUID() };
    const first = await request(app).post("/api/stock/usages").set(...authHeader(worker.accessToken)).send(body);
    const second = await request(app).post("/api/stock/usages").set(...authHeader(worker.accessToken)).send(body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.usage.id).toBe(first.body.usage.id);
    expect(await prisma.materialUsage.count()).toBe(1);
    const stock = await prisma.userMaterialStock.findFirstOrThrow({ where: { userId: worker.user.id } });
    expect(stock.quantity).toBe(14);
  });

  it("enviar el mismo pedido de materiales dos veces (mismo batchId) no lo duplica", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });
    const batchId = randomUUID();
    const body = { batchId, projectId: project.id, items: [{ itemNameFreeText: "PG", quantity: 2 }, { itemNameFreeText: "Cinta", quantity: 1 }] };

    const first = await request(app).post("/api/material-requests/batch").set(...authHeader(worker.accessToken)).send(body);
    const second = await request(app).post("/api/material-requests/batch").set(...authHeader(worker.accessToken)).send(body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.requests[0].batchId).toBe(batchId);
    expect(second.body.requests).toHaveLength(2);
    expect(await prisma.materialRequest.count()).toBe(2);
  });
});

describe("cambiar la propia contrasena (todos los roles)", () => {
  it("cada rol puede cambiar su contrasena con la actual, y la clave vieja deja de servir", async () => {
    const roles: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR, Role.MERCADERISTA, Role.TRABAJADOR_CAMPO];
    for (const role of roles) {
      const created = await createAndLoginUser(app, { role });
      const wrong = await request(app)
        .patch("/api/auth/me/password")
        .set(...authHeader(created.accessToken))
        .send({ currentPassword: "no-es-la-clave", newPassword: "NuevaClave123" });
      expect(wrong.status, `${role} con clave actual incorrecta`).toBeGreaterThanOrEqual(400);

      const changed = await request(app)
        .patch("/api/auth/me/password")
        .set(...authHeader(created.accessToken))
        .send({ currentPassword: DEFAULT_PASSWORD, newPassword: "NuevaClave123" });
      expect(changed.status, `${role} cambiando su contraseña`).toBeLessThan(300);

      const oldLogin = await request(app).post("/api/auth/login").send({ email: created.user.email, password: DEFAULT_PASSWORD });
      expect(oldLogin.status).toBe(401);
      const newLogin = await request(app).post("/api/auth/login").send({ email: created.user.email, password: "NuevaClave123" });
      expect(newLogin.status).toBe(200);
    }
  });
});
