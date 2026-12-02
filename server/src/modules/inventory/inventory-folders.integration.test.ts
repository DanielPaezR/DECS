import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

async function createItemVia(token: string, body: Record<string, unknown>) {
  return request(app)
    .post("/api/inventory")
    .set(...authHeader(token))
    .send(body);
}

describe("inventario por carpetas", () => {
  it("lista las carpetas con el Deposito primero y crea el Deposito si no existe", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    await request(app).post("/api/inventory/folders").set(...authHeader(mercaderista.accessToken)).send({ name: "Zeta" });

    const res = await request(app).get("/api/inventory/folders").set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.folders[0].isDeposit).toBe(true);
    expect(res.body.folders.map((folder: { name: string }) => folder.name)).toEqual(["Depósito", "Zeta"]);
  });

  it("un item nuevo sin carpeta cae en el Deposito, y con carpeta cae en esa", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const folderRes = await request(app)
      .post("/api/inventory/folders")
      .set(...authHeader(mercaderista.accessToken))
      .send({ name: "Herramientas Dañadas" });

    const inDeposit = await createItemVia(mercaderista.accessToken, { name: "Cable", type: "MATERIAL", unit: "m" });
    const inFolder = await createItemVia(mercaderista.accessToken, {
      name: "Taladro",
      type: "HERRAMIENTA",
      unit: "unidad",
      folderId: folderRes.body.folder.id,
    });

    const deposit = await prisma.inventoryFolder.findFirstOrThrow({ where: { isDeposit: true } });
    expect(inDeposit.body.item.folderId).toBe(deposit.id);
    expect(inFolder.body.item.folderId).toBe(folderRes.body.folder.id);
  });

  it("filtra el listado por carpeta", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const folderRes = await request(app)
      .post("/api/inventory/folders")
      .set(...authHeader(mercaderista.accessToken))
      .send({ name: "Otra" });
    await createItemVia(mercaderista.accessToken, { name: "A", type: "MATERIAL", unit: "u" });
    await createItemVia(mercaderista.accessToken, { name: "B", type: "MATERIAL", unit: "u", folderId: folderRes.body.folder.id });

    const res = await request(app)
      .get("/api/inventory")
      .query({ folderId: folderRes.body.folder.id })
      .set(...authHeader(mercaderista.accessToken));
    expect(res.body.items.map((item: { name: string }) => item.name)).toEqual(["B"]);
  });

  it("renombra y elimina carpetas vacias; el Deposito esta protegido y una carpeta con items no se borra", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const headers = authHeader(mercaderista.accessToken);
    const deposit = await prisma.inventoryFolder.create({ data: { name: "Depósito", isDeposit: true } });
    const folder = (await request(app).post("/api/inventory/folders").set(...headers).send({ name: "Vieja" })).body.folder;

    const renamed = await request(app).patch(`/api/inventory/folders/${folder.id}`).set(...headers).send({ name: "Nueva" });
    expect(renamed.body.folder.name).toBe("Nueva");

    const renameDeposit = await request(app).patch(`/api/inventory/folders/${deposit.id}`).set(...headers).send({ name: "X" });
    expect(renameDeposit.status).toBe(409);
    expect(renameDeposit.body.errorCode).toBe("INVENTORY_FOLDER_PROTECTED");
    const deleteDeposit = await request(app).delete(`/api/inventory/folders/${deposit.id}`).set(...headers);
    expect(deleteDeposit.status).toBe(409);

    await createItemVia(mercaderista.accessToken, { name: "Dentro", type: "MATERIAL", unit: "u", folderId: folder.id });
    const deleteFull = await request(app).delete(`/api/inventory/folders/${folder.id}`).set(...headers);
    expect(deleteFull.status).toBe(409);
    expect(deleteFull.body.errorCode).toBe("INVENTORY_FOLDER_NOT_EMPTY");

    const item = await prisma.inventoryItem.findFirstOrThrow({ where: { name: "Dentro" } });
    await request(app).delete(`/api/inventory/${item.id}`).set(...headers);
    const deleteEmpty = await request(app).delete(`/api/inventory/folders/${folder.id}`).set(...headers);
    expect(deleteEmpty.status).toBe(204);
  });

  it("mueve varios items de una carpeta a otra", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const headers = authHeader(mercaderista.accessToken);
    const target = (await request(app).post("/api/inventory/folders").set(...headers).send({ name: "Destino" })).body.folder;
    const a = (await createItemVia(mercaderista.accessToken, { name: "A", type: "MATERIAL", unit: "u" })).body.item;
    const b = (await createItemVia(mercaderista.accessToken, { name: "B", type: "MATERIAL", unit: "u" })).body.item;

    const res = await request(app).post("/api/inventory/move").set(...headers).send({ itemIds: [a.id, b.id], folderId: target.id });
    expect(res.status).toBe(200);
    expect(res.body.moved).toBe(2);
    expect(await prisma.inventoryItem.count({ where: { folderId: target.id } })).toBe(2);

    const missing = await request(app).post("/api/inventory/move").set(...headers).send({ itemIds: [a.id], folderId: "no-existe" });
    expect(missing.status).toBe(404);
  });

  it("solo los roles de inventario gestionan carpetas; el supervisor las lee", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const headers = authHeader(supervisor.accessToken);
    expect((await request(app).get("/api/inventory/folders").set(...headers)).status).toBe(200);
    expect((await request(app).post("/api/inventory/folders").set(...headers).send({ name: "X" })).status).toBe(403);
    expect((await request(app).post("/api/inventory/move").set(...headers).send({ itemIds: ["a"], folderId: "b" })).status).toBe(403);
  });

  it("el precio lo ven los roles de inventario pero se oculta a tecnicos y supervisores", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const created = await createItemVia(mercaderista.accessToken, { name: "Cinta", type: "MATERIAL", unit: "u", price: "12.50" });
    expect(created.status).toBe(201);

    const asManager = await request(app).get("/api/inventory").set(...authHeader(mercaderista.accessToken));
    expect(asManager.body.items[0].price).toBe("12.5");
    const asWorker = await request(app).get("/api/inventory").set(...authHeader(worker.accessToken));
    expect(asWorker.body.items[0]).not.toHaveProperty("price");

    const cleared = await request(app)
      .patch(`/api/inventory/${created.body.item.id}`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ price: "" });
    expect(cleared.body.item.price).toBeNull();
  });
});

describe("inventario — eliminar una carpeta con herramientas en uso (ej. Herramientas asignadas)", () => {
  it("con emptyIt: las herramientas que tiene un tecnico quedan sin carpeta, el resto al Deposito; al devolverse vuelven al Deposito", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const folder = await prisma.inventoryFolder.create({ data: { name: "Herramientas asignadas" } });
    const deposit = (await prisma.inventoryFolder.findFirst({ where: { isDeposit: true } })) ??
      (await prisma.inventoryFolder.create({ data: { name: "Depósito", isDeposit: true } }));
    const inUse = await prisma.inventoryItem.create({ data: { name: "Trakfil", type: "HERRAMIENTA", unit: "unidad", folderId: folder.id } });
    const free = await prisma.inventoryItem.create({ data: { name: "Escalera", type: "HERRAMIENTA", unit: "unidad", folderId: folder.id } });
    const assignment = await prisma.toolAssignment.create({ data: { itemId: inUse.id, userId: worker.user.id } });

    const blocked = await request(app).delete(`/api/inventory/folders/${folder.id}`).set(...authHeader(mercaderista.accessToken));
    expect(blocked.status).toBe(409);

    const removed = await request(app)
      .delete(`/api/inventory/folders/${folder.id}?emptyIt=true`)
      .set(...authHeader(mercaderista.accessToken));
    expect(removed.status).toBe(204);
    expect(await prisma.inventoryFolder.findUnique({ where: { id: folder.id } })).toBeNull();
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: inUse.id } })).folderId).toBeNull();
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: free.id } })).folderId).toBe(deposit.id);
    // La asignacion sigue intacta.
    expect((await prisma.toolAssignment.findUniqueOrThrow({ where: { id: assignment.id } })).returnedAt).toBeNull();

    // Al devolverla, vuelve al Deposito.
    const returned = await request(app)
      .patch(`/api/tool-assignments/${assignment.id}/return`)
      .set(...authHeader(mercaderista.accessToken));
    expect(returned.status).toBe(200);
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: inUse.id } })).folderId).toBe(deposit.id);
  });
});

describe("inventario — devolver una herramienta la deja en el Deposito", () => {
  it("aunque estuviera en otra carpeta (ej. Herramientas asignadas)", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const folder = await prisma.inventoryFolder.create({ data: { name: "Otra carpeta" } });
    const deposit = (await prisma.inventoryFolder.findFirst({ where: { isDeposit: true } })) ??
      (await prisma.inventoryFolder.create({ data: { name: "Depósito", isDeposit: true } }));
    const tool = await prisma.inventoryItem.create({ data: { name: "Vibradora", type: "HERRAMIENTA", unit: "unidad", folderId: folder.id } });
    const assignment = await prisma.toolAssignment.create({ data: { itemId: tool.id, userId: worker.user.id } });

    const res = await request(app).patch(`/api/tool-assignments/${assignment.id}/return`).set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(200);
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: tool.id } })).folderId).toBe(deposit.id);
  });
});
