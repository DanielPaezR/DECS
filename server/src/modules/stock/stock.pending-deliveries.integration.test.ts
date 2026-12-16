import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem } from "../../../tests/factories";

vi.mock("../../utils/push", () => ({
  sendPushToUser: vi.fn().mockResolvedValue(undefined),
  notifyInventoryRoles: vi.fn().mockResolvedValue(undefined),
  notifyRoles: vi.fn().mockResolvedValue(undefined),
}));

async function setup() {
  const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
  const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
  const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
  const cable = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Cable", stockQuantity: 50 });
  return { mercaderista, worker, admin, cable };
}

async function deposit(itemId: string) {
  return (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: itemId } })).stockQuantity;
}

async function send(token: string, toUserId: string, itemId: string, quantity: number) {
  const res = await request(app)
    .post("/api/stock/deliveries")
    .set(...authHeader(token))
    .send({ toUserId, items: [{ itemId, quantity }] });
  expect(res.status).toBe(201);
  return res.body.deliveries[0].batchId as string;
}

describe("stock — envios en camino (sin aceptar)", () => {
  it("se listan en /deliveries/pending y desaparecen de ahi al aceptarlos", async () => {
    const { mercaderista, worker, cable } = await setup();
    const batchId = await send(mercaderista.accessToken, worker.user.id, cable.id, 10);

    const pending = await request(app).get("/api/stock/deliveries/pending").set(...authHeader(mercaderista.accessToken));
    expect(pending.status).toBe(200);
    expect(pending.body.deliveries.map((d: { batchId: string }) => d.batchId)).toContain(batchId);

    await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    const after = await request(app).get("/api/stock/deliveries/pending").set(...authHeader(mercaderista.accessToken));
    expect(after.body.deliveries.map((d: { batchId: string }) => d.batchId)).not.toContain(batchId);
  });

  it("un tecnico no puede ver la lista de envios en camino", async () => {
    const { worker } = await setup();
    const res = await request(app).get("/api/stock/deliveries/pending").set(...authHeader(worker.accessToken));
    expect(res.status).toBe(403);
  });

  it("cancelar un envio sin aceptar devuelve el material al Deposito (una sola vez)", async () => {
    const { mercaderista, worker, cable } = await setup();
    const batchId = await send(mercaderista.accessToken, worker.user.id, cable.id, 10);
    expect(await deposit(cable.id)).toBe(40);

    const cancel = await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/cancel`)
      .set(...authHeader(mercaderista.accessToken));
    expect(cancel.status).toBe(200);
    expect(cancel.body.deliveries[0].status).toBe("RECHAZADA");
    expect(await deposit(cable.id)).toBe(50);

    const again = await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/cancel`)
      .set(...authHeader(mercaderista.accessToken));
    expect(again.status).toBe(403);
    expect(await deposit(cable.id)).toBe(50);

    // El tecnico ya no lo puede aceptar.
    const accept = await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(accept.status).toBe(404);
  });

  it("un envio ya aceptado no se puede cancelar", async () => {
    const { mercaderista, worker, cable } = await setup();
    const batchId = await send(mercaderista.accessToken, worker.user.id, cable.id, 5);
    await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    const cancel = await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/cancel`)
      .set(...authHeader(mercaderista.accessToken));
    expect(cancel.status).toBe(403);
    expect(await deposit(cable.id)).toBe(45);
  });
});

describe("desactivar un usuario libera lo que iba hacia el", () => {
  it("envios y herramientas sin aceptar vuelven al Deposito; lo que ya tenia queda a su nombre", async () => {
    const { mercaderista, worker, admin, cable } = await setup();
    const accepted = await send(mercaderista.accessToken, worker.user.id, cable.id, 5);
    await request(app)
      .patch(`/api/stock/deliveries/batches/${accepted}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    await send(mercaderista.accessToken, worker.user.id, cable.id, 10);
    expect(await deposit(cable.id)).toBe(35);

    const drill = await createInventoryItem({ type: InventoryItemType.HERRAMIENTA, name: "Taladro", stockQuantity: 2 });
    const tool = await prisma.toolAssignment.create({
      data: { itemId: drill.id, userId: worker.user.id, pendingAcceptance: true },
    });
    await prisma.inventoryItem.update({ where: { id: drill.id }, data: { stockQuantity: 1 } });

    const res = await request(app)
      .patch(`/api/auth/users/${worker.user.id}/deactivate`)
      .set(...authHeader(admin.accessToken));
    expect(res.status).toBe(200);

    expect(await deposit(cable.id)).toBe(45);
    expect(await deposit(drill.id)).toBe(2);
    const toolAfter = await prisma.toolAssignment.findUniqueOrThrow({ where: { id: tool.id } });
    expect(toolAfter.returnedAt).not.toBeNull();
    const kept = await prisma.userMaterialStock.findUnique({
      where: { userId_itemId: { userId: worker.user.id, itemId: cable.id } },
    });
    expect(kept?.quantity).toBe(5);
  });
});
