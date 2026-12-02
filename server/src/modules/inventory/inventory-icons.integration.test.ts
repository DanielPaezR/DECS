import { Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem, createTestUser } from "../../../tests/factories";

// Nunca se sube nada real a Cloudinary en tests.
const uploadImageMock = vi.fn();
const deleteImageMock = vi.fn().mockResolvedValue(undefined);
vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: (...args: unknown[]) => uploadImageMock(...args),
    deleteImage: (...args: unknown[]) => deleteImageMock(...args),
  };
});

let uploadCounter = 0;
beforeEach(() => {
  uploadCounter = 0;
  uploadImageMock.mockReset();
  uploadImageMock.mockImplementation(async () => {
    uploadCounter += 1;
    return { url: `https://res.cloudinary.com/test/folder-${uploadCounter}.jpg`, publicId: `decs/inventory/folder-${uploadCounter}` };
  });
  deleteImageMock.mockClear();
});

const PHOTO = { filename: "carpeta.jpg", contentType: "image/jpeg" };

describe("carpetas con emoji o foto", () => {
  it("se crea con emoji, con foto, o sin ninguno; y se ve en el listado", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const headers = authHeader(mercaderista.accessToken);

    const withEmoji = await request(app).post("/api/inventory/folders").set(...headers).field("name", "Eléctrico").field("emoji", "⚡");
    expect(withEmoji.status).toBe(201);
    expect(withEmoji.body.folder).toMatchObject({ name: "Eléctrico", emoji: "⚡", photoUrl: null });

    const withPhoto = await request(app)
      .post("/api/inventory/folders")
      .set(...headers)
      .field("name", "Con foto")
      .attach("photo", Buffer.from("fake"), PHOTO);
    expect(withPhoto.status).toBe(201);
    expect(withPhoto.body.folder.photoUrl).toBe("https://res.cloudinary.com/test/folder-1.jpg");

    const plain = await request(app).post("/api/inventory/folders").set(...headers).send({ name: "Sencilla" });
    expect(plain.status).toBe(201);
    expect(plain.body.folder).toMatchObject({ emoji: null, photoUrl: null });

    const list = await request(app).get("/api/inventory/folders").set(...headers);
    const byName = new Map(list.body.folders.map((folder: { name: string }) => [folder.name, folder]));
    expect(byName.get("Eléctrico")).toMatchObject({ emoji: "⚡" });
    expect(byName.get("Con foto")).toMatchObject({ photoUrl: expect.any(String) });
  });

  it("al editar: cambia el emoji, '' lo borra, una foto nueva reemplaza (y borra) la anterior, y se puede quitar", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const headers = authHeader(mercaderista.accessToken);
    const created = await request(app)
      .post("/api/inventory/folders")
      .set(...headers)
      .field("name", "Original")
      .field("emoji", "🔧")
      .attach("photo", Buffer.from("fake"), PHOTO);
    const folderId = created.body.folder.id;

    const newEmoji = await request(app).patch(`/api/inventory/folders/${folderId}`).set(...headers).field("name", "Original").field("emoji", "🔌");
    expect(newEmoji.body.folder.emoji).toBe("🔌");
    // Sin foto nueva ni removePhoto, la foto actual se conserva y no se borra nada.
    expect(newEmoji.body.folder.photoUrl).toBe("https://res.cloudinary.com/test/folder-1.jpg");
    expect(deleteImageMock).not.toHaveBeenCalled();

    const cleared = await request(app).patch(`/api/inventory/folders/${folderId}`).set(...headers).field("name", "Original").field("emoji", "");
    expect(cleared.body.folder.emoji).toBeNull();

    const replaced = await request(app)
      .patch(`/api/inventory/folders/${folderId}`)
      .set(...headers)
      .field("name", "Original")
      .attach("photo", Buffer.from("fake2"), PHOTO);
    expect(replaced.body.folder.photoUrl).toBe("https://res.cloudinary.com/test/folder-2.jpg");
    expect(deleteImageMock).toHaveBeenCalledWith("decs/inventory/folder-1");

    deleteImageMock.mockClear();
    const removed = await request(app).patch(`/api/inventory/folders/${folderId}`).set(...headers).field("name", "Original").field("removePhoto", "true");
    expect(removed.body.folder).toMatchObject({ photoUrl: null, photoPublicId: null });
    expect(deleteImageMock).toHaveBeenCalledWith("decs/inventory/folder-2");
  });

  it("al eliminar una carpeta vacia se borra tambien su foto", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const headers = authHeader(mercaderista.accessToken);
    const created = await request(app).post("/api/inventory/folders").set(...headers).field("name", "Temporal").attach("photo", Buffer.from("fake"), PHOTO);

    const res = await request(app).delete(`/api/inventory/folders/${created.body.folder.id}`).set(...headers);
    expect(res.status).toBe(204);
    expect(deleteImageMock).toHaveBeenCalledWith("decs/inventory/folder-1");
  });
});

describe("usuarios: carpeta de herramientas y material", () => {
  it("al crear: por defecto SI para quien puede tener inventario (tecnico, supervisor, jefe) y NO para el Mercaderista; se puede indicar y llevar emoji", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const create = (body: Record<string, unknown>) =>
      request(app).post("/api/auth/users").set(...authHeader(admin.accessToken)).send({ password: "ClaveSegura123", ...body });

    const worker = await create({ name: "Nuevo Tecnico", email: "tecnico@x.com", role: "TRABAJADOR_CAMPO" });
    expect(worker.status).toBe(201);
    expect(worker.body.user.hasInventoryFolder).toBe(true);

    const supervisor = await create({ name: "Super Visor", email: "super@x.com", role: "SUPERVISOR" });
    expect(supervisor.body.user.hasInventoryFolder).toBe(true);
    const merch = await create({ name: "Merca Derista", email: "merca@x.com", role: "MERCADERISTA" });
    expect(merch.body.user.hasInventoryFolder).toBe(false);

    const noFolder = await create({ name: "Sin Carpeta", email: "sincarpeta@x.com", role: "TRABAJADOR_CAMPO", hasInventoryFolder: false });
    expect(noFolder.body.user.hasInventoryFolder).toBe(false);

    const withEmoji = await create({ name: "Con Emoji", email: "emoji@x.com", role: "SUPERVISOR", hasInventoryFolder: true, inventoryEmoji: "🪜" });
    expect(withEmoji.body.user).toMatchObject({ hasInventoryFolder: true, inventoryEmoji: "🪜" });
  });

  it("el Administrador puede activar o quitar la carpeta y cambiar el emoji de un usuario existente", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const patch = (body: Record<string, unknown>) =>
      request(app).patch(`/api/auth/users/${worker.id}`).set(...authHeader(admin.accessToken)).send(body);

    const on = await patch({ hasInventoryFolder: true, inventoryEmoji: "🔋" });
    expect(on.status).toBe(200);
    expect(on.body.user).toMatchObject({ hasInventoryFolder: true, inventoryEmoji: "🔋" });

    const off = await patch({ hasInventoryFolder: false, inventoryEmoji: null });
    expect(off.body.user).toMatchObject({ hasInventoryFolder: false, inventoryEmoji: null });
  });
});

describe("Inventario > Tecnicos solo lista a quien tiene carpeta", () => {
  it("oculta a quien no la tiene, muestra el emoji, y sigue mostrando a quien tenga algo a su nombre", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: withFolder } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Con Carpeta" });
    const { user: noFolder } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Sin Carpeta" });
    const { user: holdsTool } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Sin Carpeta Pero Con Herramienta" });
    await prisma.user.update({ where: { id: withFolder.id }, data: { hasInventoryFolder: true, inventoryEmoji: "🧰" } });
    await prisma.user.update({ where: { id: noFolder.id }, data: { hasInventoryFolder: false } });
    await prisma.user.update({ where: { id: holdsTool.id }, data: { hasInventoryFolder: false } });
    const tool = await createInventoryItem();
    await prisma.toolAssignment.create({ data: { itemId: tool.id, userId: holdsTool.id } });

    const res = await request(app).get("/api/stock/views/technicians").set(...authHeader(mercaderista.accessToken));
    const byId = new Map(res.body.technicians.map((tech: { id: string }) => [tech.id, tech]));
    expect(byId.get(withFolder.id)).toMatchObject({ inventoryEmoji: "🧰" });
    expect(byId.has(noFolder.id)).toBe(false);
    expect(byId.has(holdsTool.id)).toBe(true);
  });
});
