import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem } from "../../../tests/factories";

let plateCounter = 0;
async function createVehicle(assignedToId?: string) {
  plateCounter += 1;
  return prisma.vehicle.create({
    data: { plate: `MAT-${plateCounter}-${Date.now() % 100000}`, brand: "Toyota", model: "Hilux", year: 2020, assignedToId },
  });
}

async function stockOf(vehicleId: string, itemId: string): Promise<number> {
  const row = await prisma.vehicleMaterialStock.findUnique({ where: { vehicleId_itemId: { vehicleId, itemId } } });
  return row?.quantity ?? 0;
}

/** Dos tecnicos, cada uno con su Ban; la de A ya trae 10 unidades de un material. */
async function setupTwoTechnicians() {
  const a = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Tecnico A" });
  const b = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Tecnico B" });
  const vanA = await createVehicle(a.user.id);
  const vanB = await createVehicle(b.user.id);
  const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 100 });
  await prisma.vehicleMaterialStock.create({ data: { vehicleId: vanA.id, itemId: item.id, quantity: 10 } });
  return { a, b, vanA, vanB, item };
}

describe("vehicle-materials — la Ban como deposito de materiales", () => {
  it("el tecnico asignado puede cargar material a su Ban y verlo; un tercero recibe 403", async () => {
    const owner = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const van = await createVehicle(owner.user.id);
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Cable" });

    const add = await request(app)
      .post("/api/vehicle-materials")
      .set(...authHeader(owner.accessToken))
      .send({ vehicleId: van.id, itemId: item.id, quantity: 5 });
    expect(add.status).toBe(201);
    await request(app)
      .post("/api/vehicle-materials")
      .set(...authHeader(owner.accessToken))
      .send({ vehicleId: van.id, itemId: item.id, quantity: 3 });

    const list = await request(app).get(`/api/vehicle-materials?vehicleId=${van.id}`).set(...authHeader(owner.accessToken));
    expect(list.status).toBe(200);
    expect(list.body.stocks).toHaveLength(1);
    expect(list.body.stocks[0]).toMatchObject({ quantity: 8, item: { name: "Cable" } });

    const denied = await request(app).get(`/api/vehicle-materials?vehicleId=${van.id}`).set(...authHeader(outsider.accessToken));
    expect(denied.status).toBe(403);
    const deniedAdd = await request(app)
      .post("/api/vehicle-materials")
      .set(...authHeader(outsider.accessToken))
      .send({ vehicleId: van.id, itemId: item.id, quantity: 1 });
    expect(deniedAdd.status).toBe(403);
  });

  it("solo se pueden cargar MATERIALES (una herramienta se rechaza)", async () => {
    const owner = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const van = await createVehicle(owner.user.id);
    const tool = await createInventoryItem({ type: InventoryItemType.HERRAMIENTA });

    const res = await request(app)
      .post("/api/vehicle-materials")
      .set(...authHeader(owner.accessToken))
      .send({ vehicleId: van.id, itemId: tool.id, quantity: 1 });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("ITEM_NOT_A_MATERIAL");
  });

  it("un supervisor puede VER la Ban de un tecnico (solo lectura) pero no cargarle material", async () => {
    const owner = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const van = await createVehicle(owner.user.id);
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL });

    const view = await request(app).get(`/api/vehicle-materials?vehicleId=${van.id}`).set(...authHeader(supervisor.accessToken));
    expect(view.status).toBe(200);
    const add = await request(app)
      .post("/api/vehicle-materials")
      .set(...authHeader(supervisor.accessToken))
      .send({ vehicleId: van.id, itemId: item.id, quantity: 1 });
    expect(add.status).toBe(403);
  });

  it("entregar una solicitud de material lo deja a nombre de quien lo pidio (no en la Ban), lo registra y baja el deposito central", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const van = await createVehicle(worker.user.id);
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 50 });
    const materialRequest = await prisma.materialRequest.create({
      data: { requestedById: worker.user.id, itemId: item.id, quantity: 12, reason: "obra" },
    });

    const res = await request(app)
      .patch(`/api/material-requests/${materialRequest.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "ENTREGADA" });
    expect(res.status).toBe(200);

    expect(await stockOf(van.id, item.id)).toBe(0);
    const deliveries = await prisma.materialDelivery.findMany({ where: { toUserId: worker.user.id } });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ itemId: item.id, quantity: 12, deliveredById: mercaderista.user.id, status: "PENDIENTE" });
    // Queda a su nombre recien cuando el tecnico acepta el envio.
    const accepted = await request(app)
      .patch(`/api/stock/deliveries/batches/${deliveries[0].batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    const personal = await prisma.userMaterialStock.findUniqueOrThrow({
      where: { userId_itemId: { userId: worker.user.id, itemId: item.id } },
    });
    expect(personal.quantity).toBe(12);
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(38);
  });

  it("entregar a un trabajador SIN Ban tambien queda a su nombre", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 50 });
    const materialRequest = await prisma.materialRequest.create({
      data: { requestedById: worker.user.id, itemId: item.id, quantity: 5, reason: "obra" },
    });

    const res = await request(app)
      .patch(`/api/material-requests/${materialRequest.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "ENTREGADA" });
    expect(res.status).toBe(200);
    expect(await prisma.vehicleMaterialStock.count()).toBe(0);
    const pending = await prisma.materialDelivery.findFirstOrThrow({ where: { toUserId: worker.user.id } });
    await request(app)
      .patch(`/api/stock/deliveries/batches/${pending.batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    const personal = await prisma.userMaterialStock.findUniqueOrThrow({
      where: { userId_itemId: { userId: worker.user.id, itemId: item.id } },
    });
    expect(personal.quantity).toBe(5);
  });
});

describe("vehicle-materials — envio de materiales entre tecnicos (con aceptacion)", () => {
  it("el stock NO se mueve hasta que el otro tecnico acepta; al aceptar baja en origen y sube en destino", async () => {
    const { a, b, vanA, vanB, item } = await setupTwoTechnicians();

    const created = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 4, note: "para la obra de Paradera" });
    expect(created.status).toBe(201);
    expect(created.body.transfer).toMatchObject({ status: "PENDIENTE", quantity: 4, note: "para la obra de Paradera" });
    expect(await stockOf(vanA.id, item.id)).toBe(10);
    expect(await stockOf(vanB.id, item.id)).toBe(0);

    const accepted = await request(app)
      .patch(`/api/vehicle-materials/transfers/${created.body.transfer.id}/resolve`)
      .set(...authHeader(b.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    expect(accepted.body.transfer.status).toBe("APROBADA");
    expect(await stockOf(vanA.id, item.id)).toBe(6);
    expect(await stockOf(vanB.id, item.id)).toBe(4);
    // El deposito central no se toca en un envio entre tecnicos.
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(100);
  });

  it("solo quien recibe puede resolver: ni quien envia ni un tercero", async () => {
    const { a, vanA, vanB, item } = await setupTwoTechnicians();
    const third = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const created = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 1 });

    for (const actor of [a, third]) {
      const res = await request(app)
        .patch(`/api/vehicle-materials/transfers/${created.body.transfer.id}/resolve`)
        .set(...authHeader(actor.accessToken))
        .send({ approved: true });
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe("MATERIAL_TRANSFER_NOT_YOURS_TO_RESOLVE");
    }
    expect(await stockOf(vanA.id, item.id)).toBe(10);
  });

  it("rechazar deja el stock igual, y una solicitud ya resuelta no se puede resolver de nuevo", async () => {
    const { a, b, vanA, vanB, item } = await setupTwoTechnicians();
    const created = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 3 });
    const id = created.body.transfer.id;

    const rejected = await request(app)
      .patch(`/api/vehicle-materials/transfers/${id}/resolve`)
      .set(...authHeader(b.accessToken))
      .send({ approved: false, note: "no lo necesito" });
    expect(rejected.body.transfer.status).toBe("RECHAZADA");
    expect(await stockOf(vanA.id, item.id)).toBe(10);
    expect(await stockOf(vanB.id, item.id)).toBe(0);

    const again = await request(app)
      .patch(`/api/vehicle-materials/transfers/${id}/resolve`)
      .set(...authHeader(b.accessToken))
      .send({ approved: true });
    expect(again.status).toBe(403);
    expect(again.body.errorCode).toBe("MATERIAL_TRANSFER_ALREADY_RESOLVED");
  });

  it("no se puede enviar mas de lo que hay en la Ban, ni desde una Ban ajena, ni a la misma Ban", async () => {
    const { a, b, vanA, vanB, item } = await setupTwoTechnicians();

    const tooMuch = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 11 });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.errorCode).toBe("VEHICLE_MATERIAL_INSUFFICIENT_STOCK");

    const notMine = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(b.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 1 });
    expect(notMine.status).toBe(403);

    const same = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanA.id, itemId: item.id, quantity: 1 });
    expect(same.status).toBe(400);
    expect(same.body.errorCode).toBe("MATERIAL_TRANSFER_SAME_VEHICLE");
  });

  it("si al aceptar la Ban de origen ya no tiene suficiente, falla y el envio sigue PENDIENTE", async () => {
    const { a, b, vanA, vanB, item } = await setupTwoTechnicians();
    const created = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 8 });
    await prisma.vehicleMaterialStock.update({
      where: { vehicleId_itemId: { vehicleId: vanA.id, itemId: item.id } },
      data: { quantity: 2 },
    });

    const res = await request(app)
      .patch(`/api/vehicle-materials/transfers/${created.body.transfer.id}/resolve`)
      .set(...authHeader(b.accessToken))
      .send({ approved: true });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("VEHICLE_MATERIAL_INSUFFICIENT_STOCK");
    expect(await stockOf(vanB.id, item.id)).toBe(0);
    const stillPending = await prisma.materialTransfer.findUniqueOrThrow({ where: { id: created.body.transfer.id } });
    expect(stillPending.status).toBe("PENDIENTE");
  });

  it("dos aceptaciones simultaneas no pueden dejar la Ban de origen en negativo", async () => {
    const { a, b, vanA, vanB, item } = await setupTwoTechnicians();
    const first = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 7 });
    const second = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 7 });

    const results = await Promise.all(
      [first, second].map((t) =>
        request(app)
          .patch(`/api/vehicle-materials/transfers/${t.body.transfer.id}/resolve`)
          .set(...authHeader(b.accessToken))
          .send({ approved: true }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await stockOf(vanA.id, item.id)).toBe(3);
    expect(await stockOf(vanB.id, item.id)).toBe(7);
  });

  it("si la Ban destino no tiene a nadie asignado, gestion de inventario puede aceptar", async () => {
    const { a, vanA, item } = await setupTwoTechnicians();
    const orphanVan = await createVehicle();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const created = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: orphanVan.id, itemId: item.id, quantity: 2 });

    const res = await request(app)
      .patch(`/api/vehicle-materials/transfers/${created.body.transfer.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ approved: true });
    expect(res.status).toBe(200);
    expect(await stockOf(orphanVan.id, item.id)).toBe(2);
  });
});

describe("vehicle-materials — devolver sobrante al deposito de la empresa", () => {
  it("lo acepta gestion de inventario (no otro tecnico) y el material vuelve al stock central", async () => {
    const { a, b, vanA, item } = await setupTwoTechnicians();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const created = await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, itemId: item.id, quantity: 6 });
    expect(created.status).toBe(201);
    expect(created.body.transfer.toVehicle).toBeNull();
    const id = created.body.transfer.id;

    const byWorker = await request(app)
      .patch(`/api/vehicle-materials/transfers/${id}/resolve`)
      .set(...authHeader(b.accessToken))
      .send({ approved: true });
    expect(byWorker.status).toBe(403);

    const queue = await request(app).get("/api/vehicle-materials/transfers?status=PENDIENTE").set(...authHeader(mercaderista.accessToken));
    expect(queue.status).toBe(200);
    expect(queue.body.transfers.map((t: { id: string }) => t.id)).toContain(id);

    const ok = await request(app)
      .patch(`/api/vehicle-materials/transfers/${id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ approved: true });
    expect(ok.status).toBe(200);
    expect(await stockOf(vanA.id, item.id)).toBe(4);
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(106);
  });

  it("la cola general es solo de gestion de inventario", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app).get("/api/vehicle-materials/transfers").set(...authHeader(worker.accessToken));
    expect(res.status).toBe(403);
  });
});

describe("vehicle-materials — listados del tecnico", () => {
  it("/transfers/mine trae los envios que hice y los que me hicieron; /destinations excluye mis propias Bans", async () => {
    const { a, b, vanA, vanB, item } = await setupTwoTechnicians();
    await request(app)
      .post("/api/vehicle-materials/transfers")
      .set(...authHeader(a.accessToken))
      .send({ fromVehicleId: vanA.id, toVehicleId: vanB.id, itemId: item.id, quantity: 2 });

    const mineA = await request(app).get("/api/vehicle-materials/transfers/mine").set(...authHeader(a.accessToken));
    const mineB = await request(app).get("/api/vehicle-materials/transfers/mine").set(...authHeader(b.accessToken));
    expect(mineA.body.transfers).toHaveLength(1);
    expect(mineB.body.transfers).toHaveLength(1);

    const destinations = await request(app).get("/api/vehicle-materials/transfers/destinations").set(...authHeader(a.accessToken));
    expect(destinations.body.vehicles.map((v: { id: string }) => v.id)).toEqual([vanB.id]);
    expect(destinations.body.vehicles[0].assignedTo.name).toBe("Tecnico B");
  });
});
