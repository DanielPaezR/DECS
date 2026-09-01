import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem } from "../../../tests/factories";

describe("material-requests — autoservicio (crear/ver lo propio) vs. cola de gestion", () => {
  it("un trabajador puede crear una solicitud y verla en /mine", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 10 });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const createRes = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ itemId: item.id, quantity: 3, reason: "Para terminar el trabajo" });
    expect(createRes.status).toBe(201);

    const mineRes = await request(app).get("/api/material-requests/mine").set(...authHeader(worker.accessToken));
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.requests).toHaveLength(1);
  });

  it("una solicitud por texto libre (sin itemId) tambien es valida", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ itemNameFreeText: "Cinta aislante (no esta en el catalogo)", quantity: 2, reason: "x" });
    expect(res.status).toBe(201);
  });

  it("sin itemId NI itemNameFreeText, rechaza con 400 de validacion", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ quantity: 2, reason: "x" });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("VALIDATION_ERROR");
  });

  it("SUPERVISOR y TRABAJADOR_CAMPO reciben 403 en la cola de gestion (GET / y resolve)", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 10 });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const createRes = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ itemId: item.id, quantity: 1, reason: "x" });
    const requestId = createRes.body.request.id;

    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const listRes = await request(app).get("/api/material-requests").set(...authHeader(supervisor.accessToken));
    expect(listRes.status).toBe(403);

    const resolveRes = await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({ status: "APROBADA" });
    expect(resolveRes.status).toBe(403);
  });
});

describe("material-requests — maquina de estados de resolucion", () => {
  async function createPendingRequest(itemId: string, quantity: number) {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ itemId, quantity, reason: "x" });
    return res.body.request.id as string;
  }

  it("PENDIENTE -> RECHAZADA es terminal: no se puede volver a resolver", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 10 });
    const requestId = await createPendingRequest(item.id, 2);
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const rejectRes = await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "RECHAZADA", resolutionNote: "No hay presupuesto" });
    expect(rejectRes.status).toBe(200);

    const secondRes = await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "APROBADA" });
    expect(secondRes.status).toBe(403);
    expect(secondRes.body.errorCode).toBe("INVALID_MATERIAL_REQUEST_TRANSITION");
  });

  it("PENDIENTE -> ENTREGADA directo (saltando APROBADA) es valido por diseno, y descuenta el stock", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 10 });
    const requestId = await createPendingRequest(item.id, 4);
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const res = await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "ENTREGADA" });
    expect(res.status).toBe(200);

    const updatedItem = await prisma.inventoryItem.findUnique({ where: { id: item.id } });
    expect(updatedItem?.stockQuantity).toBe(6);
  });

  it("APROBADA -> RECHAZADA no es una transicion valida (APROBADA solo puede ir a ENTREGADA)", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 10 });
    const requestId = await createPendingRequest(item.id, 1);
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "APROBADA" });

    const res = await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "RECHAZADA" });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("INVALID_MATERIAL_REQUEST_TRANSITION");
  });

  it("aprobar (sin entregar) NO descuenta stock — solo ENTREGADA lo hace", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 10 });
    const requestId = await createPendingRequest(item.id, 4);
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "APROBADA" });

    const stillFull = await prisma.inventoryItem.findUnique({ where: { id: item.id } });
    expect(stillFull?.stockQuantity).toBe(10);
  });

  it("rechaza con INSUFFICIENT_STOCK si la cantidad pedida supera el stock, y el stock no se toca", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 2 });
    const requestId = await createPendingRequest(item.id, 5);
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const res = await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "ENTREGADA" });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("INSUFFICIENT_STOCK");

    const unchanged = await prisma.inventoryItem.findUnique({ where: { id: item.id } });
    expect(unchanged?.stockQuantity).toBe(2);
  });

  it("una solicitud por texto libre (sin itemId) no toca stock al entregarse", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const createRes = await request(app)
      .post("/api/material-requests")
      .set(...authHeader(worker.accessToken))
      .send({ itemNameFreeText: "Algo fuera de catalogo", quantity: 3, reason: "x" });
    const requestId = createRes.body.request.id;

    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const res = await request(app)
      .patch(`/api/material-requests/${requestId}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ status: "ENTREGADA" });
    expect(res.status).toBe(200);
  });

  // resolveMaterialRequest usaba lectura+escritura del stock dentro de un
  // $transaction (findUnique + update), sin SELECT...FOR UPDATE ni un update
  // condicional -- bajo READ COMMITTED (default de Postgres) dos
  // resoluciones concurrentes contra el MISMO item podian ambas leer el
  // stock antes de que la otra escribiera, y ambas pasar la validacion con
  // datos ya desactualizados (lost update). Se corrigio con un UPDATE
  // atomico y condicional (updateMany con stockQuantity >= quantity en el
  // WHERE + decrement en el mismo UPDATE) -- estos tests verifican el fix
  // con aserciones exactas (no solo "no queda negativo").
  it("dos resoluciones concurrentes contra el mismo item: solo UNA se entrega si no alcanza para las dos", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 5 });
    const requestId1 = await createPendingRequest(item.id, 4);
    const requestId2 = await createPendingRequest(item.id, 4);
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const [res1, res2] = await Promise.all([
      request(app)
        .patch(`/api/material-requests/${requestId1}/resolve`)
        .set(...authHeader(mercaderista.accessToken))
        .send({ status: "ENTREGADA" }),
      request(app)
        .patch(`/api/material-requests/${requestId2}/resolve`)
        .set(...authHeader(mercaderista.accessToken))
        .send({ status: "ENTREGADA" }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 400]); // exactamente una entregada, la otra rechazada
    const failed = res1.status === 400 ? res1 : res2;
    expect(failed.body.errorCode).toBe("INSUFFICIENT_STOCK");

    const finalItem = await prisma.inventoryItem.findUnique({ where: { id: item.id } });
    expect(finalItem!.stockQuantity).toBe(1); // 5 - 4, ni negativo ni "perdido"
  });

  it("tres resoluciones concurrentes con stock para una sola: exactamente una se entrega", async () => {
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 3 });
    const requestIds = await Promise.all([
      createPendingRequest(item.id, 3),
      createPendingRequest(item.id, 3),
      createPendingRequest(item.id, 3),
    ]);
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const results = await Promise.all(
      requestIds.map((requestId) =>
        request(app)
          .patch(`/api/material-requests/${requestId}/resolve`)
          .set(...authHeader(mercaderista.accessToken))
          .send({ status: "ENTREGADA" }),
      ),
    );

    const succeeded = results.filter((r) => r.status === 200);
    const rejected = results.filter((r) => r.status === 400);
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    expect(rejected.every((r) => r.body.errorCode === "INSUFFICIENT_STOCK")).toBe(true);

    const finalItem = await prisma.inventoryItem.findUnique({ where: { id: item.id } });
    expect(finalItem!.stockQuantity).toBe(0);
  });
});
