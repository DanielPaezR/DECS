import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createInventoryItem } from "../../../tests/factories";

describe("Supervisor con 'Inventario' en Permisos gestiona el inventario", () => {
  it("sin el permiso: ve el catalogo pero no gestiona; con el permiso: gestiona como el Mercaderista", async () => {
    const gerente = await createAndLoginUser(app, { role: Role.GERENTE });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 2 });
    const auth = authHeader(supervisor.accessToken);

    // Por defecto apagado: lo de siempre sigue funcionando.
    const mine = await request(app).get("/api/permissions/mine").set(...auth);
    expect(mine.body.permissions.INVENTARIO).toBe(false);
    expect((await request(app).get("/api/inventory").set(...auth)).status).toBe(200);
    expect((await request(app).get("/api/stock/deliveries/pending").set(...auth)).status).toBe(403);
    expect((await request(app).post(`/api/inventory/${item.id}/purchases`).set(...auth).field("quantity", "1")).status).toBe(
      403,
    );
    const listBefore = await request(app).get("/api/inventory").set(...auth);
    expect(listBefore.body.items[0].price).toBeUndefined();

    // El Gerente le da Inventario.
    const patch = await request(app)
      .patch(`/api/permissions/${supervisor.user.id}`)
      .set(...authHeader(gerente.accessToken))
      .send({ feature: "INVENTARIO", granted: true });
    expect(patch.status).toBe(200);

    expect((await request(app).get("/api/stock/deliveries/pending").set(...auth)).status).toBe(200);
    const purchase = await request(app).post(`/api/inventory/${item.id}/purchases`).set(...auth).field("quantity", "3");
    expect(purchase.status).toBe(201);
    expect(purchase.body.item.stockQuantity).toBe(5);
    const listAfter = await request(app).get("/api/inventory").set(...auth);
    expect("price" in listAfter.body.items[0]).toBe(true);

    // Y se lo puede quitar de nuevo.
    await request(app)
      .patch(`/api/permissions/${supervisor.user.id}`)
      .set(...authHeader(gerente.accessToken))
      .send({ feature: "INVENTARIO", granted: false });
    expect((await request(app).get("/api/stock/deliveries/pending").set(...auth)).status).toBe(403);
    expect((await request(app).get("/api/inventory").set(...auth)).status).toBe(200);
  });
});
