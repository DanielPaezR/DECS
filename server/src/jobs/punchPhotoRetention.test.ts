import { PunchType, Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../config/prisma";
import { createTestUser } from "../../tests/factories";
import { deleteExpiredPunchPhotos, PHOTO_RETENTION_MONTHS } from "./punchPhotoRetention";

// Mismo criterio que time-entries.integration.test.ts: nunca se ejercita una
// llamada real a Cloudinary en tests (.env.test usa credenciales dummy).
// deleteImage queda mockeada para confirmar que SE LLAMA con el public_id
// correcto, sin depender de la red. vi.mock se "hoistea" por encima de los
// imports de arriba (comportamiento estandar de Vitest), asi que el import
// estatico de punchPhotoRetention ya ve la version mockeada de storage.ts.
const deleteImageMock = vi.fn().mockResolvedValue(undefined);
vi.mock("../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/storage")>();
  return {
    ...actual,
    deleteImage: (...args: Parameters<typeof actual.deleteImage>) => deleteImageMock(...args),
  };
});

function monthsAgo(months: number): Date {
  const date = new Date();
  date.setMonth(date.getMonth() - months);
  return date;
}

async function createPunchWithPhoto(userId: string, timestamp: Date, publicId: string | null = "decs/punch-photos/fake") {
  return prisma.timeEntry.create({
    data: {
      userId,
      type: PunchType.ENTRADA,
      timestamp,
      photoUrl: publicId ? `https://res.cloudinary.com/test-cloud/image/upload/${publicId}.jpg` : null,
      photoPublicId: publicId,
    },
  });
}

describe("deleteExpiredPunchPhotos — retencion de fotos de marcacion (2 meses)", () => {
  // deleteImageMock es un mock de modulo (vi.mock a nivel de archivo, no de
  // instancia por test) -- sin limpiarlo, las llamadas de un test se
  // acumulan en el conteo del siguiente.
  beforeEach(() => {
    deleteImageMock.mockClear();
  });

  it("borra la foto (Cloudinary + los campos en la fila) de una marcacion de mas de 2 meses, sin borrar la marcacion en si", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const oldEntry = await createPunchWithPhoto(user.id, monthsAgo(PHOTO_RETENTION_MONTHS + 1), "decs/punch-photos/vieja");

    const result = await deleteExpiredPunchPhotos();

    expect(result.deletedCount).toBe(1);
    expect(deleteImageMock).toHaveBeenCalledWith("decs/punch-photos/vieja", "image");

    const refreshed = await prisma.timeEntry.findUnique({ where: { id: oldEntry.id } });
    expect(refreshed).not.toBeNull(); // la marcacion sigue existiendo
    expect(refreshed!.photoUrl).toBeNull();
    expect(refreshed!.photoPublicId).toBeNull();
    expect(refreshed!.type).toBe(PunchType.ENTRADA); // el resto del registro intacto
  });

  it("NO toca una marcacion con foto dentro de los 2 meses de retencion", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const recentEntry = await createPunchWithPhoto(user.id, monthsAgo(1), "decs/punch-photos/reciente");

    const result = await deleteExpiredPunchPhotos();

    expect(result.deletedCount).toBe(0);
    expect(deleteImageMock).not.toHaveBeenCalled();

    const refreshed = await prisma.timeEntry.findUnique({ where: { id: recentEntry.id } });
    expect(refreshed!.photoUrl).not.toBeNull();
    expect(refreshed!.photoPublicId).toBe("decs/punch-photos/reciente");
  });

  it("ignora marcaciones sin foto (photoPublicId null), sin importar la antiguedad", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    await createPunchWithPhoto(user.id, monthsAgo(PHOTO_RETENTION_MONTHS + 6), null);

    const result = await deleteExpiredPunchPhotos();

    expect(result.deletedCount).toBe(0);
    expect(deleteImageMock).not.toHaveBeenCalled();
  });

  it("si Cloudinary falla al borrar, igual limpia la referencia en la base (best effort, no bloquea el resto del job)", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const oldEntry = await createPunchWithPhoto(user.id, monthsAgo(PHOTO_RETENTION_MONTHS + 1), "decs/punch-photos/falla");
    deleteImageMock.mockRejectedValueOnce(new Error("Cloudinary caido"));

    const result = await deleteExpiredPunchPhotos();

    expect(result.deletedCount).toBe(1);
    const refreshed = await prisma.timeEntry.findUnique({ where: { id: oldEntry.id } });
    expect(refreshed!.photoUrl).toBeNull();
    expect(refreshed!.photoPublicId).toBeNull();
  });

  it("procesa varias marcaciones vencidas de distintos trabajadores en un mismo tick", async () => {
    const { user: workerA } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.MERCADERISTA });
    await createPunchWithPhoto(workerA.id, monthsAgo(PHOTO_RETENTION_MONTHS + 1), "decs/punch-photos/a");
    await createPunchWithPhoto(workerB.id, monthsAgo(PHOTO_RETENTION_MONTHS + 3), "decs/punch-photos/b");

    const result = await deleteExpiredPunchPhotos();

    expect(result.deletedCount).toBe(2);
    expect(deleteImageMock).toHaveBeenCalledTimes(2);
  });
});
