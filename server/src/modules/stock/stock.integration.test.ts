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

// Nunca se manda un push real en tests.
vi.mock("../../utils/push", () => ({
  sendPushToUser: vi.fn().mockResolvedValue(undefined),
  notifyInventoryRoles: vi.fn().mockResolvedValue(undefined),
  notifyRoles: vi.fn().mockResolvedValue(undefined),
}));

let plateCounter = 0;
async function createVehicle(assignedToId?: string) {
  plateCounter += 1;
  return prisma.vehicle.create({
    data: { plate: `STK-${plateCounter}-${Date.now() % 100000}`, brand: "Toyota", model: "Hilux", year: 2020, assignedToId },
  });
}

async function setup() {
  const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
  const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Tecnico Uno" });
  const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
  const cable = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Cable", stockQuantity: 100 });
  await prisma.inventoryItem.update({ where: { id: cable.id }, data: { price: 2.5 } });
  return { mercaderista, worker, admin, cable };
}

async function personalStock(userId: string, itemId: string): Promise<number> {
  const row = await prisma.userMaterialStock.findUnique({ where: { userId_itemId: { userId, itemId } } });
  return row?.quantity ?? 0;
}

async function depositStock(itemId: string): Promise<number> {
  return (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: itemId } })).stockQuantity;
}

describe("stock — entregas del Deposito a un tecnico", () => {
  it("baja el Deposito, sube el stock del tecnico y deja registro (varios materiales en un envio)", async () => {
    const { mercaderista, worker, cable } = await setup();
    const breaker = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Breaker", stockQuantity: 10 });

    const res = await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({
        toUserId: worker.user.id,
        note: "Para Paraguana",
        items: [
          { itemId: cable.id, quantity: 30 },
          { itemId: breaker.id, quantity: 2 },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.deliveries).toHaveLength(2);
    expect(new Set(res.body.deliveries.map((d: { batchId: string }) => d.batchId)).size).toBe(1);

    expect(await depositStock(cable.id)).toBe(70);
    expect(await depositStock(breaker.id)).toBe(8);
    // Pendiente: no entra a su Ban hasta que el tecnico lo acepta.
    expect(res.body.deliveries[0].status).toBe("PENDIENTE");
    expect(await personalStock(worker.user.id, cable.id)).toBe(0);
    const pending = await request(app).get("/api/stock/deliveries/mine").set(...authHeader(worker.accessToken));
    expect(pending.body.deliveries).toHaveLength(2);
    const accepted = await request(app)
      .patch(`/api/stock/deliveries/batches/${res.body.deliveries[0].batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    expect(await personalStock(worker.user.id, cable.id)).toBe(30);
    expect(await personalStock(worker.user.id, breaker.id)).toBe(2);
    const again = await request(app)
      .patch(`/api/stock/deliveries/batches/${res.body.deliveries[0].batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(again.status).toBe(404);
    expect(await personalStock(worker.user.id, cable.id)).toBe(30);
    const delivery = await prisma.materialDelivery.findFirstOrThrow({ where: { itemId: cable.id } });
    expect(Number(delivery.unitPrice)).toBe(2.5);
    expect(delivery.deliveredById).toBe(mercaderista.user.id);
  });

  it("es atomica: sin stock suficiente en uno de los materiales no se entrega ninguno", async () => {
    const { mercaderista, worker, cable } = await setup();
    const scarce = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Escaso", stockQuantity: 1 });

    const res = await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({
        toUserId: worker.user.id,
        items: [
          { itemId: cable.id, quantity: 10 },
          { itemId: scarce.id, quantity: 5 },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("INSUFFICIENT_STOCK");
    expect(await depositStock(cable.id)).toBe(100);
    expect(await personalStock(worker.user.id, cable.id)).toBe(0);
    expect(await prisma.materialDelivery.count()).toBe(0);
  });

  it("rechaza herramientas, destinatarios que no pueden tener inventario y a quien no es de inventario", async () => {
    const { mercaderista, worker, cable } = await setup();
    const tool = await createInventoryItem({ type: InventoryItemType.HERRAMIENTA, stockQuantity: 5 });
    // El Mercaderista maneja el Deposito: no recibe entregas (el jefe y los supervisores si).
    const admin = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const post = (token: string, body: object) =>
      request(app).post("/api/stock/deliveries").set(...authHeader(token)).send(body);

    expect((await post(mercaderista.accessToken, { toUserId: worker.user.id, items: [{ itemId: tool.id, quantity: 1 }] })).body.errorCode).toBe(
      "ITEM_NOT_A_MATERIAL",
    );
    expect((await post(mercaderista.accessToken, { toUserId: admin.user.id, items: [{ itemId: cable.id, quantity: 1 }] })).body.errorCode).toBe(
      "STOCK_RECIPIENT_INVALID",
    );
    expect((await post(worker.accessToken, { toUserId: worker.user.id, items: [{ itemId: cable.id, quantity: 1 }] })).status).toBe(403);
  });

  it("dos entregas concurrentes de lo ultimo que hay: solo una pasa y el Deposito no queda negativo", async () => {
    const { mercaderista, worker } = await setup();
    const last = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 5 });
    const send = () =>
      request(app)
        .post("/api/stock/deliveries")
        .set(...authHeader(mercaderista.accessToken))
        .send({ toUserId: worker.user.id, items: [{ itemId: last.id, quantity: 5 }] });

    const results = await Promise.all([send(), send()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await depositStock(last.id)).toBe(0);
    expect(await prisma.materialDelivery.count({ where: { itemId: last.id, status: "PENDIENTE" } })).toBe(1);
  });

  it("si el tecnico rechaza el envio, el material vuelve al Deposito; otro tecnico no puede aceptarlo por el", async () => {
    const { mercaderista, worker, cable } = await setup();
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: worker.user.id, items: [{ itemId: cable.id, quantity: 40 }] });
    const batchId = res.body.deliveries[0].batchId;
    expect(await depositStock(cable.id)).toBe(60);

    const notYours = await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/resolve`)
      .set(...authHeader(other.accessToken))
      .send({ approved: true });
    expect(notYours.status).toBe(404);

    const rejected = await request(app)
      .patch(`/api/stock/deliveries/batches/${batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: false });
    expect(rejected.status).toBe(200);
    expect(await depositStock(cable.id)).toBe(100);
    expect(await personalStock(worker.user.id, cable.id)).toBe(0);
    // Las rechazadas no salen en el listado de entregas.
    const list = await request(app).get("/api/stock/deliveries").set(...authHeader(mercaderista.accessToken));
    expect(list.body.deliveries.filter((d: { batchId: string }) => d.batchId === batchId)).toHaveLength(0);
  });
});

describe("devolucion de material de un tecnico al Deposito (la acepta Mary)", () => {
  it("nada se mueve hasta que inventario la acepta; al aceptar baja del tecnico (nombre + Ban) y sube el Deposito", async () => {
    const { mercaderista, worker, cable } = await setup();
    await prisma.userMaterialStock.create({ data: { userId: worker.user.id, itemId: cable.id, quantity: 3 } });
    const van = await createVehicle(worker.user.id);
    await prisma.vehicleMaterialStock.create({ data: { vehicleId: van.id, itemId: cable.id, quantity: 4 } });

    const sent = await request(app)
      .post("/api/stock/transfers")
      .set(...authHeader(worker.accessToken))
      .send({ toDeposit: true, itemId: cable.id, quantity: 5, note: "sobro" });
    expect(sent.status).toBe(201);
    expect(sent.body.transfer.toUserId).toBeNull();
    expect(await depositStock(cable.id)).toBe(100);

    const queue = await request(app).get("/api/stock/transfers/deposit").set(...authHeader(mercaderista.accessToken));
    expect(queue.body.transfers.map((t: { id: string }) => t.id)).toContain(sent.body.transfer.id);
    const forbidden = await request(app).get("/api/stock/transfers/deposit").set(...authHeader(worker.accessToken));
    expect(forbidden.status).toBe(403);

    // El tecnico no puede aceptar su propia devolucion.
    const selfAccept = await request(app)
      .patch(`/api/stock/transfers/${sent.body.transfer.id}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(selfAccept.status).toBe(403);

    const accepted = await request(app)
      .patch(`/api/stock/transfers/${sent.body.transfer.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    expect(await depositStock(cable.id)).toBe(105);
    expect(await personalStock(worker.user.id, cable.id)).toBe(0);
    const vanRow = await prisma.vehicleMaterialStock.findUniqueOrThrow({
      where: { vehicleId_itemId: { vehicleId: van.id, itemId: cable.id } },
    });
    expect(vanRow.quantity).toBe(2);
  });
});

describe("historial de movimientos del inventario", () => {
  it("muestra entregas y devoluciones con de/para, estado y hora de aceptacion; filtra por tecnico y estado", async () => {
    const { mercaderista, worker, cable } = await setup();
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Tecnico Dos" });
    const delivery = await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: worker.user.id, items: [{ itemId: cable.id, quantity: 10 }] });
    await request(app)
      .patch(`/api/stock/deliveries/batches/${delivery.body.deliveries[0].batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    const giveBack = await request(app)
      .post("/api/stock/transfers")
      .set(...authHeader(worker.accessToken))
      .send({ toDeposit: true, itemId: cable.id, quantity: 2 });
    await request(app)
      .patch(`/api/stock/transfers/${giveBack.body.transfer.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ approved: true });
    await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: other.user.id, items: [{ itemId: cable.id, quantity: 1 }] });

    const res = await request(app)
      .get("/api/stock/movements")
      .query({ userId: worker.user.id })
      .set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(200);
    const rows = res.body.movements as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    const entrega = rows.find((row) => row.type === "ENTREGA")!;
    expect(entrega).toMatchObject({ from: "Depósito", to: "Tecnico Uno", status: "ACEPTADA", quantity: 10, resolvedBy: "Tecnico Uno" });
    expect(entrega.resolvedAt).toBeTruthy();
    const devolucion = rows.find((row) => row.type === "DEVOLUCION")!;
    expect(devolucion).toMatchObject({ from: "Tecnico Uno", to: "Depósito", status: "ACEPTADA" });
    expect(devolucion.resolvedBy).toBe(mercaderista.user.name);

    const pending = await request(app)
      .get("/api/stock/movements")
      .query({ status: "PENDIENTE" })
      .set(...authHeader(mercaderista.accessToken));
    expect(pending.body.movements.some((row: { to: string }) => row.to === "Tecnico Dos")).toBe(true);
    expect(pending.body.movements.every((row: { status: string }) => row.status === "PENDIENTE")).toBe(true);

    const forbidden = await request(app).get("/api/stock/movements").set(...authHeader(worker.accessToken));
    expect(forbidden.status).toBe(403);
  });
});

describe("stock — material usado en proyectos", () => {
  async function withProjectAndActivity() {
    const base = await setup();
    const project = await createTestProject({ createdById: base.admin.user.id, name: "Paraguana 7 E" });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [base.worker.user.id] });
    await prisma.userMaterialStock.create({ data: { userId: base.worker.user.id, itemId: base.cable.id, quantity: 20 } });
    return { ...base, project, activity };
  }

  it("el trabajador marca material usado: baja su stock personal y queda en la carpeta del proyecto con el precio del momento", async () => {
    const { worker, cable, project, activity, mercaderista } = await withProjectAndActivity();

    const res = await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, activityId: activity.id, itemId: cable.id, quantity: 8, source: "PERSONAL", note: "tablero" });
    expect(res.status).toBe(201);
    expect(await personalStock(worker.user.id, cable.id)).toBe(12);

    const detail = await request(app)
      .get(`/api/stock/views/projects/${project.id}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(detail.status).toBe(200);
    expect(detail.body.usages).toHaveLength(1);
    expect(detail.body.totals[0]).toMatchObject({ quantity: 8, cost: 20 });
    expect(detail.body.totalCost).toBe(20);
  });

  it("no deja usar mas de lo que tiene a su nombre", async () => {
    const { worker, cable, project } = await withProjectAndActivity();
    const res = await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, itemId: cable.id, quantity: 21, source: "PERSONAL" });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("USER_MATERIAL_INSUFFICIENT_STOCK");
    expect(await personalStock(worker.user.id, cable.id)).toBe(20);
    expect(await prisma.materialUsage.count()).toBe(0);
  });

  it("puede usar lo que hay en SU Ban, pero no la de otro", async () => {
    const { worker, cable, project } = await withProjectAndActivity();
    const ownVan = await createVehicle(worker.user.id);
    const otherVan = await createVehicle();
    await prisma.vehicleMaterialStock.create({ data: { vehicleId: ownVan.id, itemId: cable.id, quantity: 6 } });

    const ok = await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, itemId: cable.id, quantity: 4, source: "VEHICLE", vehicleId: ownVan.id });
    expect(ok.status).toBe(201);
    expect((await prisma.vehicleMaterialStock.findFirstOrThrow({ where: { vehicleId: ownVan.id } })).quantity).toBe(2);
    expect(await personalStock(worker.user.id, cable.id)).toBe(20);

    const foreign = await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, itemId: cable.id, quantity: 1, source: "VEHICLE", vehicleId: otherVan.id });
    expect(foreign.status).toBe(403);
    expect(foreign.body.errorCode).toBe("MATERIAL_USAGE_VEHICLE_NOT_YOURS");

    const noVehicle = await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, itemId: cable.id, quantity: 1, source: "VEHICLE" });
    expect(noVehicle.status).toBe(400);
  });

  it("un trabajador no puede registrar material en un proyecto donde no tiene actividades", async () => {
    const { worker, cable, admin } = await withProjectAndActivity();
    const foreignProject = await createTestProject({ createdById: admin.user.id, name: "Ajeno" });
    const res = await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: foreignProject.id, itemId: cable.id, quantity: 1, source: "PERSONAL" });
    expect(res.status).toBe(404);
  });

  it("la Mercaderista corrige la cantidad (el stock se ajusta) y borra el registro (todo vuelve)", async () => {
    const { worker, cable, project, mercaderista } = await withProjectAndActivity();
    const usage = (
      await request(app)
        .post("/api/stock/usages")
        .set(...authHeader(worker.accessToken))
        .send({ projectId: project.id, itemId: cable.id, quantity: 8, source: "PERSONAL" })
    ).body.usage;
    expect(await personalStock(worker.user.id, cable.id)).toBe(12);

    const lower = await request(app)
      .patch(`/api/stock/usages/${usage.id}`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ quantity: 5 });
    expect(lower.status).toBe(200);
    expect(lower.body.usage.editedBy.id).toBe(mercaderista.user.id);
    expect(await personalStock(worker.user.id, cable.id)).toBe(15);

    const tooMuch = await request(app)
      .patch(`/api/stock/usages/${usage.id}`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ quantity: 50 });
    expect(tooMuch.status).toBe(400);
    expect(await personalStock(worker.user.id, cable.id)).toBe(15);

    const removed = await request(app)
      .delete(`/api/stock/usages/${usage.id}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(removed.status).toBe(204);
    expect(await personalStock(worker.user.id, cable.id)).toBe(20);
    expect(await prisma.materialUsage.count()).toBe(0);

    const asWorker = await request(app)
      .patch(`/api/stock/usages/${usage.id}`)
      .set(...authHeader(worker.accessToken))
      .send({ quantity: 1 });
    expect(asWorker.status).toBe(403);
  });

  it("el trabajador solo ve sus propios registros y sin precios", async () => {
    const { worker, cable, project } = await withProjectAndActivity();
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await createTestActivity({ projectId: project.id, assignedUserIds: [other.user.id] });
    await prisma.userMaterialStock.create({ data: { userId: other.user.id, itemId: cable.id, quantity: 5 } });

    await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, itemId: cable.id, quantity: 1, source: "PERSONAL" });
    await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(other.accessToken))
      .send({ projectId: project.id, itemId: cable.id, quantity: 2, source: "PERSONAL" });

    const mine = await request(app).get("/api/stock/usages").set(...authHeader(worker.accessToken));
    expect(mine.body.usages).toHaveLength(1);
    expect(mine.body.usages[0]).not.toHaveProperty("unitPrice");
    expect(mine.body.usages[0].item).not.toHaveProperty("price");

    const myStock = await request(app).get("/api/stock/mine").set(...authHeader(worker.accessToken));
    expect(myStock.body.personal[0].quantity).toBe(19);
    expect(myStock.body.personal[0].item).not.toHaveProperty("price");
  });
});

describe("stock — carpetas virtuales Tecnicos y Proyectos, borrado de items e informes", () => {
  it("Tecnicos: muestra herramientas, materiales a su nombre y lo de su Ban por separado", async () => {
    const { mercaderista, worker, cable } = await setup();
    const taladro = await createInventoryItem({ type: InventoryItemType.HERRAMIENTA, name: "Taladro" });
    await prisma.toolAssignment.create({ data: { itemId: taladro.id, userId: worker.user.id } });
    await prisma.userMaterialStock.create({ data: { userId: worker.user.id, itemId: cable.id, quantity: 7 } });
    const van = await createVehicle(worker.user.id);
    await prisma.vehicleMaterialStock.create({ data: { vehicleId: van.id, itemId: cable.id, quantity: 3 } });

    const list = await request(app).get("/api/stock/views/technicians").set(...authHeader(mercaderista.accessToken));
    expect(list.status).toBe(200);
    const row = list.body.technicians.find((t: { id: string }) => t.id === worker.user.id);
    expect(row).toMatchObject({ toolCount: 1, materialCount: 1, vanMaterialCount: 1 });

    const detail = await request(app)
      .get(`/api/stock/views/technicians/${worker.user.id}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(detail.body.tools).toHaveLength(1);
    expect(detail.body.materials[0].quantity).toBe(7);
    expect(detail.body.vehicles[0].materials[0].quantity).toBe(3);

    const forbidden = await request(app).get("/api/stock/views/technicians").set(...authHeader(worker.accessToken));
    expect(forbidden.status).toBe(403);
  });

  it("un tecnico dado de baja solo sigue en la lista mientras tenga herramientas o material a su nombre", async () => {
    const { mercaderista, cable } = await setup();
    const leaver = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Se Fue Con Material" });
    const clean = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Se Fue Limpio" });
    await prisma.userMaterialStock.create({ data: { userId: leaver.user.id, itemId: cable.id, quantity: 4 } });
    await prisma.user.updateMany({ where: { id: { in: [leaver.user.id, clean.user.id] } }, data: { isActive: false } });

    const list = await request(app).get("/api/stock/views/technicians").set(...authHeader(mercaderista.accessToken));
    const byId = new Map(list.body.technicians.map((t: { id: string; isActive: boolean }) => [t.id, t]));
    expect(byId.get(leaver.user.id)).toMatchObject({ isActive: false, materialCount: 1 });
    expect(byId.has(clean.user.id)).toBe(false);

    // Al devolver todo, deja de aparecer.
    await prisma.userMaterialStock.deleteMany({ where: { userId: leaver.user.id } });
    const after = await request(app).get("/api/stock/views/technicians").set(...authHeader(mercaderista.accessToken));
    expect(after.body.technicians.some((t: { id: string }) => t.id === leaver.user.id)).toBe(false);
  });

  it("no se puede borrar un item con stock en tecnicos o con historial de entregas", async () => {
    const { mercaderista, worker, cable } = await setup();
    await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: worker.user.id, items: [{ itemId: cable.id, quantity: 1 }] });

    const res = await request(app).delete(`/api/inventory/${cable.id}`).set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("INVENTORY_ITEM_HAS_HISTORY");
  });

  it("los informes se descargan en Excel y en PDF para proyecto, tecnico, carpeta, entregas y general", async () => {
    const { mercaderista, worker, cable, admin } = await setup();
    const project = await createTestProject({ createdById: admin.user.id, name: "Paraguana 7 E" });
    await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: worker.user.id, items: [{ itemId: cable.id, quantity: 10 }] });
    await request(app)
      .post("/api/stock/usages")
      .set(...authHeader(worker.accessToken))
      .send({ projectId: project.id, itemId: cable.id, quantity: 4, source: "PERSONAL" });
    const deposit = await request(app).get("/api/inventory/folders").set(...authHeader(mercaderista.accessToken));
    const folderId = deposit.body.folders[0].id;

    const scopes: Array<[string, string | undefined]> = [
      ["project", project.id],
      ["technician", worker.user.id],
      ["folder", folderId],
      ["deliveries", undefined],
      ["movements", undefined],
      ["general", undefined],
    ];
    for (const [scope, id] of scopes) {
      const xlsx = await request(app)
        .get("/api/stock/export")
        .query({ scope, id, format: "xlsx" })
        .set(...authHeader(mercaderista.accessToken))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => cb(null, Buffer.concat(chunks)));
        });
      expect(xlsx.status).toBe(200);
      expect(xlsx.headers["content-disposition"]).toContain(".xlsx");
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe("PK");

      const pdf = await request(app)
        .get("/api/stock/export")
        .query({ scope, id, format: "pdf" })
        .set(...authHeader(mercaderista.accessToken))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => cb(null, Buffer.concat(chunks)));
        });
      expect(pdf.status).toBe(200);
      expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
    }

    const missingId = await request(app)
      .get("/api/stock/export")
      .query({ scope: "project" })
      .set(...authHeader(mercaderista.accessToken));
    expect(missingId.status).toBe(400);
    const asWorker = await request(app)
      .get("/api/stock/export")
      .query({ scope: "general" })
      .set(...authHeader(worker.accessToken));
    expect(asWorker.status).toBe(403);
  });
});

describe("corregir el material a nombre de un tecnico", () => {
  async function give(workerId: string, itemId: string, quantity: number) {
    await prisma.userMaterialStock.create({ data: { userId: workerId, itemId, quantity } });
  }
  const patch = (token: string, userId: string, itemId: string, body: Record<string, unknown>) =>
    request(app).patch(`/api/stock/technicians/${userId}/materials/${itemId}`).set(...authHeader(token)).send(body);

  it("cambia la cantidad sin tocar el Deposito, y con returnToDeposit lo que baja vuelve al Deposito", async () => {
    const { mercaderista, worker, cable } = await setup();
    await give(worker.user.id, cable.id, 10);

    const plain = await patch(mercaderista.accessToken, worker.user.id, cable.id, { quantity: 7 });
    expect(plain.status).toBe(200);
    expect(await personalStock(worker.user.id, cable.id)).toBe(7);
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(100);

    const returned = await patch(mercaderista.accessToken, worker.user.id, cable.id, { quantity: 2, returnToDeposit: true });
    expect(returned.status).toBe(200);
    expect(await personalStock(worker.user.id, cable.id)).toBe(2);
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(105);

    // Subir la cantidad con returnToDeposit no toca el Deposito.
    await patch(mercaderista.accessToken, worker.user.id, cable.id, { quantity: 4, returnToDeposit: true });
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(105);
  });

  it("0 lo deja sin material (ya no aparece en su detalle); negativos y material ajeno se rechazan; el trabajador no puede", async () => {
    const { mercaderista, worker, cable } = await setup();
    await give(worker.user.id, cable.id, 3);

    expect((await patch(mercaderista.accessToken, worker.user.id, cable.id, { quantity: -1 })).status).toBe(400);
    expect((await patch(worker.accessToken, worker.user.id, cable.id, { quantity: 1 })).status).toBe(403);
    const other = await createInventoryItem({ type: InventoryItemType.MATERIAL, name: "Otro" });
    expect((await patch(mercaderista.accessToken, worker.user.id, other.id, { quantity: 1 })).status).toBe(404);

    expect((await patch(mercaderista.accessToken, worker.user.id, cable.id, { quantity: 0 })).status).toBe(200);
    const detail = await request(app).get(`/api/stock/views/technicians/${worker.user.id}`).set(...authHeader(mercaderista.accessToken));
    expect(detail.body.materials).toHaveLength(0);
  });
});

describe("entrega de material para un proyecto", () => {
  it("guarda el proyecto en la entrega, sale en el detalle del tecnico y se puede filtrar; sin proyecto sigue funcionando", async () => {
    const { mercaderista, worker, cable } = await setup();
    const project = await createTestProject({ createdById: mercaderista.user.id, name: "Fotoceldas Casa Azul" });
    const post = (body: Record<string, unknown>) =>
      request(app)
        .post("/api/stock/deliveries")
        .set(...authHeader(mercaderista.accessToken))
        .send({ toUserId: worker.user.id, items: [{ itemId: cable.id, quantity: 5 }], ...body });

    const forProject = await post({ projectId: project.id });
    expect(forProject.status).toBe(201);
    expect(forProject.body.deliveries[0].project).toMatchObject({ id: project.id, name: "Fotoceldas Casa Azul" });

    expect((await post({})).body.deliveries[0].project).toBeNull();
    expect((await post({ projectId: "no-existe" })).status).toBe(404);

    const detail = await request(app).get(`/api/stock/views/technicians/${worker.user.id}`).set(...authHeader(mercaderista.accessToken));
    expect(detail.body.deliveries.some((delivery: { project: { id: string } | null }) => delivery.project?.id === project.id)).toBe(true);

    const filtered = await request(app).get(`/api/stock/deliveries?projectId=${project.id}`).set(...authHeader(mercaderista.accessToken));
    expect(filtered.body.deliveries).toHaveLength(1);
    // El 404 no descontó nada del Deposito: 2 entregas de 5.
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(90);
  });
});

describe("entrega directa a un proyecto (gasto, con o sin tecnico)", () => {
  it("solo proyecto: baja el Deposito y queda como gasto del proyecto, sin tocar a ningun tecnico", async () => {
    const { mercaderista, worker, cable } = await setup();
    const project = await createTestProject({ createdById: mercaderista.user.id, name: "Fotoceldas Casa Azul" });
    const auth = authHeader(mercaderista.accessToken);

    const response = await request(app)
      .post("/api/stock/deliveries")
      .set(...auth)
      .send({ projectId: project.id, items: [{ itemId: cable.id, quantity: 7 }], note: "fotocelda" });
    expect(response.status).toBe(201);
    expect(response.body.deliveries).toHaveLength(0);

    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(93);
    expect(await prisma.materialDelivery.count({ where: { projectId: project.id } })).toBe(0);
    expect(await personalStock(worker.user.id, cable.id)).toBe(0);

    const usages = await request(app).get(`/api/stock/usages?projectId=${project.id}`).set(...auth);
    expect(usages.body.usages).toHaveLength(1);
    expect(usages.body.usages[0]).toMatchObject({ quantity: 7, source: "DEPOSIT", note: "fotocelda" });

    // Si se borra el registro, el material vuelve al Deposito.
    const removed = await request(app).delete(`/api/stock/usages/${usages.body.usages[0].id}`).set(...auth);
    expect(removed.status).toBe(204);
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(100);
  });

  it("tecnico y proyecto: el proyecto es solo informativo, el material va al inventario del tecnico (por aceptar) y no se carga al proyecto", async () => {
    const { mercaderista, worker, cable } = await setup();
    const project = await createTestProject({ createdById: mercaderista.user.id });
    const auth = authHeader(mercaderista.accessToken);

    const response = await request(app)
      .post("/api/stock/deliveries")
      .set(...auth)
      .send({ toUserId: worker.user.id, projectId: project.id, items: [{ itemId: cable.id, quantity: 4 }] });
    expect(response.status).toBe(201);
    expect(response.body.deliveries).toHaveLength(1);
    expect(response.body.deliveries[0].status).toBe("PENDIENTE");
    expect(response.body.deliveries[0].projectId).toBe(project.id);
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(96);
    expect(await prisma.materialUsage.count({ where: { projectId: project.id } })).toBe(0);

    // Al aceptarlo, entra a su inventario (de ahi marca lo que usa en el proyecto).
    const accept = await request(app)
      .patch(`/api/stock/deliveries/batches/${response.body.deliveries[0].batchId}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(accept.status).toBe(200);
    expect(await personalStock(worker.user.id, cable.id)).toBe(4);
  });

  it("pide al menos tecnico o proyecto y respeta el stock del Deposito", async () => {
    const { mercaderista, cable } = await setup();
    const project = await createTestProject({ createdById: mercaderista.user.id });
    const auth = authHeader(mercaderista.accessToken);
    const post = (body: Record<string, unknown>) => request(app).post("/api/stock/deliveries").set(...auth).send(body);

    expect((await post({ items: [{ itemId: cable.id, quantity: 1 }] })).status).toBe(400);
    expect((await post({ projectId: project.id, items: [{ itemId: cable.id, quantity: 500 }] })).status).toBe(400);
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(100);
  });
});

describe("pase de material entre tecnicos", () => {
  async function withStock() {
    const base = await setup();
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, name: "Tecnico Dos" });
    await prisma.userMaterialStock.create({ data: { userId: base.worker.user.id, itemId: base.cable.id, quantity: 10 } });
    return { ...base, other };
  }

  it("cuenta lo de la Ban del tecnico como parte de su inventario: pasa material repartido entre su nombre y su Ban, a un compañero sin Ban", async () => {
    const { worker, other, cable } = await withStock(); // 10 a su nombre
    const van = await createVehicle(worker.user.id);
    await prisma.vehicleMaterialStock.create({ data: { vehicleId: van.id, itemId: cable.id, quantity: 5 } });

    const sent = await request(app)
      .post("/api/stock/transfers")
      .set(...authHeader(worker.accessToken))
      .send({ toUserId: other.user.id, itemId: cable.id, quantity: 13 });
    expect(sent.status).toBe(201);

    const accepted = await request(app)
      .patch(`/api/stock/transfers/${sent.body.transfer.id}/resolve`)
      .set(...authHeader(other.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    expect(await personalStock(worker.user.id, cable.id)).toBe(0);
    const vanRow = await prisma.vehicleMaterialStock.findUniqueOrThrow({
      where: { vehicleId_itemId: { vehicleId: van.id, itemId: cable.id } },
    });
    expect(vanRow.quantity).toBe(2);
    expect(await personalStock(other.user.id, cable.id)).toBe(13);

    const tooMuch = await request(app)
      .post("/api/stock/transfers")
      .set(...authHeader(worker.accessToken))
      .send({ toUserId: other.user.id, itemId: cable.id, quantity: 3 });
    expect(tooMuch.status).toBe(400);
  });

  it("nada se mueve hasta que quien recibe acepta; al aceptar pasa de uno a otro", async () => {
    const { worker, other, cable } = await withStock();

    const sent = await request(app)
      .post("/api/stock/transfers")
      .set(...authHeader(worker.accessToken))
      .send({ toUserId: other.user.id, itemId: cable.id, quantity: 4, note: "para la obra" });
    expect(sent.status).toBe(201);
    expect(sent.body.transfer).toMatchObject({ status: "PENDIENTE", quantity: 4 });
    expect(await personalStock(worker.user.id, cable.id)).toBe(10);

    const inbox = await request(app).get("/api/stock/transfers/mine").set(...authHeader(other.accessToken));
    expect(inbox.body.transfers).toHaveLength(1);

    // Quien envia no puede aceptar por el otro.
    const notYours = await request(app)
      .patch(`/api/stock/transfers/${sent.body.transfer.id}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: true });
    expect(notYours.status).toBe(403);

    const accepted = await request(app)
      .patch(`/api/stock/transfers/${sent.body.transfer.id}/resolve`)
      .set(...authHeader(other.accessToken))
      .send({ approved: true });
    expect(accepted.status).toBe(200);
    expect(accepted.body.transfer.status).toBe("APROBADA");
    expect(await personalStock(worker.user.id, cable.id)).toBe(6);
    expect(await personalStock(other.user.id, cable.id)).toBe(4);
    // El Deposito no cambia.
    expect((await prisma.inventoryItem.findUnique({ where: { id: cable.id } }))?.stockQuantity).toBe(100);

    const again = await request(app)
      .patch(`/api/stock/transfers/${sent.body.transfer.id}/resolve`)
      .set(...authHeader(other.accessToken))
      .send({ approved: true });
    expect(again.status).toBe(403);
  });

  it("rechazar (o cancelar quien lo envio) no mueve nada", async () => {
    const { worker, other, cable } = await withStock();
    const post = async () =>
      (
        await request(app)
          .post("/api/stock/transfers")
          .set(...authHeader(worker.accessToken))
          .send({ toUserId: other.user.id, itemId: cable.id, quantity: 3 })
      ).body.transfer.id as string;

    const first = await post();
    const rejected = await request(app)
      .patch(`/api/stock/transfers/${first}/resolve`)
      .set(...authHeader(other.accessToken))
      .send({ approved: false });
    expect(rejected.body.transfer.status).toBe("RECHAZADA");

    const second = await post();
    const cancelled = await request(app)
      .patch(`/api/stock/transfers/${second}/resolve`)
      .set(...authHeader(worker.accessToken))
      .send({ approved: false });
    expect(cancelled.body.transfer.status).toBe("RECHAZADA");

    expect(await personalStock(worker.user.id, cable.id)).toBe(10);
    expect(await personalStock(other.user.id, cable.id)).toBe(0);
  });

  it("valida cantidad, destinatario y que el material siga ahi al aceptar", async () => {
    const { worker, other, mercaderista, cable } = await withStock();
    const send = (body: Record<string, unknown>) =>
      request(app).post("/api/stock/transfers").set(...authHeader(worker.accessToken)).send(body);

    expect((await send({ toUserId: other.user.id, itemId: cable.id, quantity: 11 })).status).toBe(400);
    expect((await send({ toUserId: worker.user.id, itemId: cable.id, quantity: 1 })).status).toBe(400);
    expect((await send({ toUserId: mercaderista.user.id, itemId: cable.id, quantity: 1 })).status).toBe(400);

    const pending = await send({ toUserId: other.user.id, itemId: cable.id, quantity: 8 });
    // Mientras tanto gasto parte del material: ya no alcanza para el pase.
    await prisma.userMaterialStock.update({
      where: { userId_itemId: { userId: worker.user.id, itemId: cable.id } },
      data: { quantity: 5 },
    });
    const accept = await request(app)
      .patch(`/api/stock/transfers/${pending.body.transfer.id}/resolve`)
      .set(...authHeader(other.accessToken))
      .send({ approved: true });
    expect(accept.status).toBe(400);
    expect(accept.body.errorCode).toBe("USER_MATERIAL_INSUFFICIENT_STOCK");
    expect(await personalStock(other.user.id, cable.id)).toBe(0);
  });
});

describe("inventario para todos (jefe y supervisores tambien)", () => {
  it("el Deposito le puede entregar al Administrador y un tecnico le puede pasar material", async () => {
    const { mercaderista, worker, cable } = await setup();
    const boss = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const delivered = await request(app)
      .post("/api/stock/deliveries")
      .set(...authHeader(mercaderista.accessToken))
      .send({ toUserId: boss.user.id, items: [{ itemId: cable.id, quantity: 5 }] });
    expect(delivered.status).toBe(201);

    await prisma.userMaterialStock.create({ data: { userId: worker.user.id, itemId: cable.id, quantity: 4 } });
    const passed = await request(app)
      .post("/api/stock/transfers")
      .set(...authHeader(worker.accessToken))
      .send({ toUserId: boss.user.id, itemId: cable.id, quantity: 2 });
    expect(passed.status).toBe(201);

    const recipients = await request(app).get("/api/stock/transfers/recipients").set(...authHeader(worker.accessToken));
    expect(recipients.body.users.map((u: { id: string }) => u.id)).toContain(boss.user.id);
  });
});
