import { InventoryItemType, Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem, createTestProject } from "../../../tests/factories";
import { getProjectChatRecipientIds } from "../chat/chat.service";

vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: vi.fn().mockResolvedValue({ url: "https://res.cloudinary.com/test/tool-incident.jpg", publicId: "decs/tool-incidents/x" }),
  };
});


// Nunca se manda un push real en tests: se espian los dos puntos de salida.
const sendPushMock = vi.fn().mockResolvedValue(undefined);
const notifyInventoryMock = vi.fn().mockResolvedValue(undefined);
const notifyRolesMock = vi.fn().mockResolvedValue(undefined);
vi.mock("../../utils/push", () => ({
  sendPushToUser: (...args: unknown[]) => sendPushMock(...args),
  notifyInventoryRoles: (...args: unknown[]) => notifyInventoryMock(...args),
  notifyRoles: (...args: unknown[]) => notifyRolesMock(...args),
}));

beforeEach(() => {
  sendPushMock.mockClear();
  notifyInventoryMock.mockClear();
  notifyRolesMock.mockClear();
});

describe("notificaciones de solicitudes de materiales", () => {
  it("un pedido con varios materiales avisa UNA vez a Mercaderista/Admin/Gerente, con trabajador, proyecto y materiales", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Carlos Pérez" });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const cable = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Cable" });
    const project = await createTestProject({ createdById: admin.user.id, name: "Paraguana 7 E" });

    const res = await request(app)
      .post("/api/material-requests/batch")
      .set(...authHeader(worker.accessToken))
      .send({
        projectId: project.id,
        items: [
          { itemId: cable.id, quantity: 10 },
          { itemNameFreeText: "Breaker 35A", quantity: 2 },
          { itemNameFreeText: "PG", quantity: 2 },
        ],
      });
    expect(res.status).toBe(201);

    expect(notifyInventoryMock).toHaveBeenCalledTimes(1);
    const payload = notifyInventoryMock.mock.calls[0][0] as { title: string; body: string; url: string };
    expect(payload.url).toBe("/material-requests");
    expect(payload.body).toContain("Carlos Pérez");
    expect(payload.body).toContain("Paraguana 7 E");
    expect(payload.body).toContain("10 Cable");
    expect(payload.body).toContain("y 1 más");
  });

  it("un pedido suelto tambien avisa", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ itemNameFreeText: "Cinta", quantity: 1, reason: "x" });
    expect(res.status).toBe(201);
    expect(notifyInventoryMock).toHaveBeenCalledTimes(1);
  });

  it("al aprobar o rechazar, avisa al trabajador que pidio", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const created = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ itemNameFreeText: "Cinta", quantity: 1, reason: "x" });
    sendPushMock.mockClear();

    const res = await request(app)
      .patch(`/api/material-requests/${created.body.request.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "APROBADA" });
    expect(res.status).toBe(200);

    expect(sendPushMock).toHaveBeenCalledTimes(1);
    const [userId, payload] = sendPushMock.mock.calls[0] as [string, { title: string; url: string }];
    expect(userId).toBe(worker.user.id);
    expect(payload.title).toContain("aprobada");
    expect(payload.url).toBe("/request-materials");
  });
});

describe("chat de proyecto", () => {
  it("la Mercaderista tambien recibe el aviso de mensajes nuevos", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });

    const recipients = await getProjectChatRecipientIds(project.id);
    expect(recipients).toContain(mercaderista.user.id);
  });
});

describe("GET /api/alerts — contadores pendientes por rol", () => {
  it("cuenta lo que cada rol puede atender y deja en 0 lo demas", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    await prisma.materialRequest.createMany({
      data: [
        { requestedById: worker.user.id, itemNameFreeText: "A", quantity: 1, reason: "", status: "PENDIENTE" },
        { requestedById: worker.user.id, itemNameFreeText: "B", quantity: 1, reason: "", status: "PENDIENTE" },
        { requestedById: worker.user.id, itemNameFreeText: "C", quantity: 1, reason: "", status: "ENTREGADA" },
      ],
    });
    await prisma.advanceRequest.create({ data: { userId: worker.user.id, amount: 50 } });

    const get = async (token: string) =>
      (await request(app).get("/api/alerts").set(...authHeader(token))).body.counts as Record<string, number>;

    const asMercaderista = await get(mercaderista.accessToken);
    expect(asMercaderista.materialRequests).toBe(2);
    expect(asMercaderista.advances).toBe(0);

    const asAdmin = await get(admin.accessToken);
    expect(asAdmin.materialRequests).toBe(2);
    expect(asAdmin.advances).toBe(1);

    const asSupervisor = await get(supervisor.accessToken);
    expect(asSupervisor.materialRequests).toBe(0);

    const asWorker = await get(worker.accessToken);
    expect(Object.values(asWorker).every((value) => value === 0)).toBe(true);

    const anonymous = await request(app).get("/api/alerts");
    expect(anonymous.status).toBe(401);
  });

  it("Mi vehiculo: cuenta lo que el tecnico tiene por aceptar y baja al aceptarlo", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const cable = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Cable", stockQuantity: 50 });
    const breaker = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Breaker", stockQuantity: 5 });
    const tool = await createInventoryItem({ name: "Indicador de fase" });

    const get = async (token: string) =>
      (await request(app).get("/api/alerts").set(...authHeader(token))).body.counts as Record<string, number>;
    expect((await get(worker.accessToken)).toAccept).toBe(0);

    // Un envio del Deposito con dos materiales cuenta como uno (se acepta junto).
    const delivery = await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: worker.user.id, items: [{ itemId: cable.id, quantity: 10 }, { itemId: breaker.id, quantity: 1 }] });
    expect(delivery.status).toBe(201);
    const assignment = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: tool.id, userId: worker.user.id });
    expect(assignment.status).toBe(201);

    expect((await get(worker.accessToken)).toAccept).toBe(2);
    expect((await get(other.accessToken)).toAccept).toBe(0);
    expect(sendPushMock).toHaveBeenCalledWith(worker.user.id, expect.objectContaining({ url: "/my-vehicle/materials" }));

    await request(app)
      .patch(`/api/stock/deliveries/batches/${delivery.body.deliveries[0].batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    await request(app)
      .patch(`/api/tool-assignments/${assignment.body.assignment.id}/accept`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect((await get(worker.accessToken)).toAccept).toBe(0);
  });
});

describe("GET /api/alerts — lo que le enviaron al usuario y no ha aceptado", () => {
  it("una herramienta enviada desde el Deposito a un Gerente cuenta en toAccept hasta que la acepta", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const gerente = await createAndLoginUser(app, { role: Role.GERENTE });
    const item = await createInventoryItem({ type: InventoryItemType.HERRAMIENTA, name: "Indicador de fase" });

    const assigned = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: gerente.user.id });
    expect(assigned.status).toBe(201);

    const get = async (token: string) =>
      (await request(app).get("/api/alerts").set(...authHeader(token))).body.counts as Record<string, number>;
    expect((await get(gerente.accessToken)).toAccept).toBe(1);
    expect((await get(mercaderista.accessToken)).toAccept).toBe(0);

    await prisma.toolAssignment.update({ where: { id: assigned.body.assignment.id }, data: { pendingAcceptance: false } });
    expect((await get(gerente.accessToken)).toAccept).toBe(0);
  });
});

describe("notificaciones de reportes de herramienta y de vehiculo", () => {
  it("un reporte de herramienta avisa a los roles de inventario y, al atenderlo, al trabajador", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Luis Díaz" });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const taladro = await createInventoryItem({ name: "Taladro" });
    const assignment = await prisma.toolAssignment.create({ data: { itemId: taladro.id, userId: worker.user.id } });

    const created = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(worker.accessToken))
      .field("toolAssignmentId", assignment.id).field("type", "DANIO").field("description", "Se rompió el mandril").attach("photo", Buffer.from("img"), { filename: "danio.jpg", contentType: "image/jpeg" });
    expect(created.status).toBe(201);
    expect(notifyInventoryMock).toHaveBeenCalledTimes(1);
    const payload = notifyInventoryMock.mock.calls[0][0] as { title: string; body: string; url: string };
    expect(payload.title).toBe("Herramienta dañada");
    expect(payload.body).toBe("Luis Díaz: Taladro");
    expect(payload.url).toBe("/tool-incidents");

    sendPushMock.mockClear();
    const resolved = await request(app)
      .patch(`/api/tool-incident-reports/${created.body.report.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ resolutionNote: "Reparado" });
    expect(resolved.status).toBe(200);
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock.mock.calls[0][0]).toBe(worker.user.id);
  });

  it("un reporte de vehiculo avisa a gestion (sin Mercaderista) y se cuenta en los pendientes", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Ana Soto" });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const vehicle = await prisma.vehicle.create({
      data: { plate: "AB-123", brand: "Toyota", model: "Hilux", year: 2020, assignedToId: worker.user.id },
    });

    const created = await request(app)
      .post(`/api/vehicles/${vehicle.id}/incidents`)
      .set(...authHeader(worker.accessToken))
      .send({ type: "DANIO", description: "Golpe en la puerta" });
    expect(created.status).toBe(201);

    expect(notifyRolesMock).toHaveBeenCalledTimes(1);
    const [roles, payload] = notifyRolesMock.mock.calls[0] as [string[], { body: string; url: string }];
    expect(roles).toEqual(expect.arrayContaining(["ADMINISTRADOR", "GERENTE", "SUPERVISOR"]));
    expect(roles).not.toContain("MERCADERISTA");
    expect(payload.body).toContain("Ana Soto");
    expect(payload.body).toContain("AB-123");
    expect(payload.url).toBe("/vehicle-incidents");

    const counts = (await request(app).get("/api/alerts").set(...authHeader(admin.accessToken))).body.counts;
    expect(counts.vehicleIncidents).toBe(1);
  });
});
