import { InventoryItemType, MaterialRequestStatus, Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem, createTestUser } from "../../../tests/factories";

// Mismo criterio que time-entries/vehicles/fuel-requests: nunca se ejercita
// una subida real a Cloudinary en tests (.env.test usa credenciales dummy).
// uploadImage/deleteImage quedan mockeadas, multer (imageUpload, sin
// mockear) sigue parseando el multipart real.
const uploadImageMock = vi.fn().mockResolvedValue({
  url: "https://res.cloudinary.com/test-cloud/image/upload/fake-item-photo.jpg",
  publicId: "decs/inventory/fake-item-photo",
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

describe("inventory — lectura abierta, gestion exclusiva de MERCADERISTA/ADMINISTRADOR/GERENTE", () => {
  it("SUPERVISOR y TRABAJADOR_CAMPO pueden leer el catalogo", async () => {
    await createInventoryItem({ name: "Martillo" });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const resSup = await request(app).get("/api/inventory").set(...authHeader(supervisor.accessToken));
    const resWorker = await request(app).get("/api/inventory").set(...authHeader(worker.accessToken));
    expect(resSup.status).toBe(200);
    expect(resWorker.status).toBe(200);
  });

  it("SUPERVISOR recibe 403 al intentar crear/editar/borrar (no esta en INVENTORY_ROLES)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const item = await createInventoryItem();

    const createRes = await request(app)
      .post("/api/inventory")
      .set(...authHeader(supervisor.accessToken))
      .send({ name: "X", type: "MATERIAL", unit: "unidad" });
    expect(createRes.status).toBe(403);

    const updateRes = await request(app)
      .patch(`/api/inventory/${item.id}`)
      .set(...authHeader(supervisor.accessToken))
      .send({ name: "Y" });
    expect(updateRes.status).toBe(403);

    const deleteRes = await request(app).delete(`/api/inventory/${item.id}`).set(...authHeader(supervisor.accessToken));
    expect(deleteRes.status).toBe(403);
  });

  it("MERCADERISTA SI puede crear/editar/borrar", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const createRes = await request(app)
      .post("/api/inventory")
      .set(...authHeader(mercaderista.accessToken))
      .send({ name: "Guantes", type: "MATERIAL", unit: "par", stockQuantity: 20 });
    expect(createRes.status).toBe(201);
    const itemId = createRes.body.item.id;

    const updateRes = await request(app)
      .patch(`/api/inventory/${itemId}`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ stockQuantity: 25 });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.item.stockQuantity).toBe(25);

    const deleteRes = await request(app)
      .delete(`/api/inventory/${itemId}`)
      .set(...authHeader(mercaderista.accessToken));
    expect(deleteRes.status).toBe(204);
  });
});

describe("inventory — foto del ítem (opcional, Cloudinary mockeado)", () => {
  beforeEach(() => {
    uploadImageMock.mockClear();
    deleteImageMock.mockClear();
  });

  it("crear con foto sube la imagen y guarda photoUrl/photoPublicId", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const res = await request(app)
      .post("/api/inventory")
      .set(...authHeader(mercaderista.accessToken))
      .field("name", "Taladro con foto")
      .field("type", "HERRAMIENTA")
      .field("unit", "unidad")
      .attach("photo", Buffer.from("fake-image-bytes"), { filename: "taladro.jpg", contentType: "image/jpeg" });

    expect(res.status).toBe(201);
    expect(res.body.item.photoUrl).toBe("https://res.cloudinary.com/test-cloud/image/upload/fake-item-photo.jpg");
    expect(res.body.item.photoPublicId).toBe("decs/inventory/fake-item-photo");
    expect(uploadImageMock).toHaveBeenCalledTimes(1);
  });

  it("crear sin foto no llama a Cloudinary y queda sin photoUrl", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const res = await request(app)
      .post("/api/inventory")
      .set(...authHeader(mercaderista.accessToken))
      .send({ name: "Sin foto", type: "MATERIAL", unit: "unidad" });

    expect(res.status).toBe(201);
    expect(res.body.item.photoUrl).toBeNull();
    expect(uploadImageMock).not.toHaveBeenCalled();
  });

  it("actualizar con una foto nueva borra la anterior de Cloudinary", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const item = await prisma.inventoryItem.update({
      where: { id: (await createInventoryItem()).id },
      data: { photoUrl: "https://res.cloudinary.com/test-cloud/image/upload/vieja.jpg", photoPublicId: "decs/inventory/vieja" },
    });

    const res = await request(app)
      .patch(`/api/inventory/${item.id}`)
      .set(...authHeader(mercaderista.accessToken))
      .attach("photo", Buffer.from("fake-image-bytes-2"), { filename: "nueva.jpg", contentType: "image/jpeg" });

    expect(res.status).toBe(200);
    expect(res.body.item.photoPublicId).toBe("decs/inventory/fake-item-photo");
    expect(deleteImageMock).toHaveBeenCalledWith("decs/inventory/vieja");
  });

  it("lowStockThreshold vacio ('' en el multipart) se guarda como null, no como 0", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const created = await createInventoryItem();
    const item = await prisma.inventoryItem.update({ where: { id: created.id }, data: { lowStockThreshold: 5 } });

    const res = await request(app)
      .patch(`/api/inventory/${item.id}`)
      .set(...authHeader(mercaderista.accessToken))
      .field("lowStockThreshold", "");

    expect(res.status).toBe(200);
    expect(res.body.item.lowStockThreshold).toBeNull();
  });
});

describe("inventory — guardas de borrado", () => {
  it("un item sin historial se borra sin problema", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const item = await createInventoryItem();

    const res = await request(app).delete(`/api/inventory/${item.id}`).set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(204);
  });

  it("un item con una asignacion YA DEVUELTA sigue bloqueando el borrado (se bloquea por cualquier historial, no solo activo)", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const item = await createInventoryItem({ type: InventoryItemType.HERRAMIENTA });

    const assignment = await prisma.toolAssignment.create({
      data: { itemId: item.id, userId: worker.id, returnedAt: new Date() },
    });
    expect(assignment.returnedAt).not.toBeNull();

    const res = await request(app).delete(`/api/inventory/${item.id}`).set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("INVENTORY_ITEM_HAS_ACTIVE_ASSIGNMENTS");
  });

  it("un item con una solicitud PENDIENTE bloquea el borrado", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL });

    await prisma.materialRequest.create({
      data: { itemId: item.id, requestedById: worker.id, quantity: 1, reason: "x", status: MaterialRequestStatus.PENDIENTE },
    });

    const res = await request(app).delete(`/api/inventory/${item.id}`).set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("INVENTORY_ITEM_HAS_PENDING_REQUESTS");
  });

  it("un item con una solicitud ya RECHAZADA (no pendiente) SI se puede borrar", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const item = await createInventoryItem({ type: InventoryItemType.MATERIAL });

    await prisma.materialRequest.create({
      data: { itemId: item.id, requestedById: worker.id, quantity: 1, reason: "x", status: MaterialRequestStatus.RECHAZADA },
    });

    const res = await request(app).delete(`/api/inventory/${item.id}`).set(...authHeader(mercaderista.accessToken));
    expect(res.status).toBe(204);
  });
});
