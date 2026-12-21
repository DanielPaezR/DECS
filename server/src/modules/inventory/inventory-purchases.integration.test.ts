import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem } from "../../../tests/factories";

// Nunca se sube nada a Cloudinary en tests: la factura queda con una URL de ejemplo.
const uploadImageMock = vi.fn().mockResolvedValue({
  url: "https://res.cloudinary.com/test-cloud/image/upload/fake-invoice.jpg",
  publicId: "decs/inventory-invoices/fake-invoice",
});
const deleteImageMock = vi.fn().mockResolvedValue(undefined);
vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: (...args: Parameters<typeof actual.uploadImage>) => uploadImageMock(...args),
    deleteImage: (...args: Parameters<typeof actual.deleteImage>) => deleteImageMock(...args),
  };
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

describe("inventory — agregar compra de un item existente", () => {
  it("suma al stock, deja el precio nuevo, guarda la factura y sale en el historial", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const item = await createInventoryItem({ name: "Cable 12 AWG", type: InventoryItemType.MATERIAL, stockQuantity: 10 });

    const res = await request(app)
      .post(`/api/inventory/${item.id}/purchases`)
      .set(...authHeader(mercaderista.accessToken))
      .field("quantity", "25")
      .field("unitPrice", "1.75")
      .field("supplier", "Proveedor de ejemplo")
      .attach("invoice", PNG, { filename: "factura.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    expect(res.body.item.stockQuantity).toBe(35);
    expect(Number(res.body.item.price)).toBe(1.75);
    expect(res.body.purchase.invoicePhotoUrl).toContain("fake-invoice");
    expect(uploadImageMock).toHaveBeenCalledWith(expect.any(Buffer), { folder: "decs/inventory-invoices" });

    const list = await request(app)
      .get("/api/inventory/purchases")
      .query({ itemId: item.id })
      .set(...authHeader(mercaderista.accessToken));
    expect(list.status).toBe(200);
    expect(list.body.purchases).toHaveLength(1);
    expect(list.body.purchases[0].createdBy.id).toBe(mercaderista.user.id);

    const movements = await request(app)
      .get("/api/stock/movements")
      .query({ type: "COMPRA" })
      .set(...authHeader(mercaderista.accessToken));
    expect(movements.status).toBe(200);
    expect(movements.body.movements).toHaveLength(1);
    expect(movements.body.movements[0]).toMatchObject({
      type: "COMPRA",
      quantity: 25,
      from: "Proveedor de ejemplo",
      to: "Depósito",
      invoicePhotoUrl: expect.stringContaining("fake-invoice"),
    });
  });

  it("sin precio ni factura tambien vale y no cambia el precio del item", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 0 });
    await prisma.inventoryItem.update({ where: { id: item.id }, data: { price: 3 } });

    const res = await request(app)
      .post(`/api/inventory/${item.id}/purchases`)
      .set(...authHeader(admin.accessToken))
      .field("quantity", "4");
    expect(res.status).toBe(201);
    expect(res.body.item.stockQuantity).toBe(4);
    expect(Number(res.body.item.price)).toBe(3);
  });

  it("cantidad invalida -> 400; supervisor y tecnico -> 403", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL });

    const bad = await request(app)
      .post(`/api/inventory/${item.id}/purchases`)
      .set(...authHeader(mercaderista.accessToken))
      .field("quantity", "0");
    expect(bad.status).toBe(400);

    for (const user of [supervisor, worker]) {
      const res = await request(app)
        .post(`/api/inventory/${item.id}/purchases`)
        .set(...authHeader(user.accessToken))
        .field("quantity", "3");
      expect(res.status).toBe(403);
    }
  });

  it("borrar una compra resta lo sumado, pero no si ese material ya salio", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 0 });

    const created = await request(app)
      .post(`/api/inventory/${item.id}/purchases`)
      .set(...authHeader(mercaderista.accessToken))
      .field("quantity", "5");
    const purchaseId = created.body.purchase.id;

    await prisma.inventoryItem.update({ where: { id: item.id }, data: { stockQuantity: 2 } });
    const blocked = await request(app)
      .delete(`/api/inventory/purchases/${purchaseId}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(blocked.status).toBe(409);
    expect(blocked.body.errorCode ?? blocked.body.code).toBe("INVENTORY_PURCHASE_STOCK_USED");

    await prisma.inventoryItem.update({ where: { id: item.id }, data: { stockQuantity: 5 } });
    const ok = await request(app)
      .delete(`/api/inventory/purchases/${purchaseId}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(ok.status).toBe(204);
    const after = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.stockQuantity).toBe(0);
  });

  it("un item con compras no se puede borrar (se guarda el registro de la factura)", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL, stockQuantity: 0 });
    await request(app)
      .post(`/api/inventory/${item.id}/purchases`)
      .set(...authHeader(mercaderista.accessToken))
      .field("quantity", "1");
    const res = await request(app).delete(`/api/inventory/${item.id}`).set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(409);
  });
});
