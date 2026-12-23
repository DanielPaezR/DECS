import { Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

// Nunca se sube nada a Cloudinary en tests: URL de ejemplo.
const uploadImageMock = vi.fn().mockResolvedValue({
  url: "https://res.cloudinary.com/test-cloud/image/upload/fake-vehicle.jpg",
  publicId: "decs/vehicles/fake-vehicle",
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

describe("Flota — foto del vehiculo", () => {
  it("gestion pone, cambia y quita la foto; el tecnico no puede", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const vehicle = await prisma.vehicle.create({ data: { plate: "A-000001", brand: "Marca", model: "Modelo", year: 2020 } });

    const put = await request(app)
      .put(`/api/vehicles/${vehicle.id}/photo`)
      .set(...authHeader(admin.accessToken))
      .attach("photo", PNG, { filename: "carro.png", contentType: "image/png" });
    expect(put.status).toBe(200);
    expect(put.body.vehicle.photoUrl).toContain("fake-vehicle");
    expect(uploadImageMock).toHaveBeenCalledWith(expect.any(Buffer), { folder: "decs/vehicles" });

    const list = await request(app).get("/api/vehicles").set(...authHeader(admin.accessToken));
    expect(list.body.vehicles[0].photoUrl).toContain("fake-vehicle");

    // Cambiarla borra la anterior.
    deleteImageMock.mockClear();
    await request(app)
      .put(`/api/vehicles/${vehicle.id}/photo`)
      .set(...authHeader(admin.accessToken))
      .attach("photo", PNG, { filename: "carro.png", contentType: "image/png" });
    expect(deleteImageMock).toHaveBeenCalledWith("decs/vehicles/fake-vehicle");

    const denied = await request(app)
      .put(`/api/vehicles/${vehicle.id}/photo`)
      .set(...authHeader(worker.accessToken))
      .attach("photo", PNG, { filename: "carro.png", contentType: "image/png" });
    expect(denied.status).toBe(403);

    const noFile = await request(app).put(`/api/vehicles/${vehicle.id}/photo`).set(...authHeader(admin.accessToken));
    expect(noFile.status).toBe(400);

    const removed = await request(app).delete(`/api/vehicles/${vehicle.id}/photo`).set(...authHeader(admin.accessToken));
    expect(removed.status).toBe(200);
    expect(removed.body.vehicle.photoUrl).toBeNull();
  });
});
