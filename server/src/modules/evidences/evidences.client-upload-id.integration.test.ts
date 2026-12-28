import { Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject } from "../../../tests/factories";

// Nada sale a Cloudinary: subida, busqueda y borrado van mockeados.
const uploadImage = vi.fn(async () => ({ url: "https://example.com/evidencia.jpg", publicId: "decs/evidences/foto1" }));
const deleteImage = vi.fn(async () => undefined);
vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: (...args: unknown[]) => uploadImage(...(args as [])),
    deleteImage: (...args: unknown[]) => deleteImage(...(args as [])),
    findUploadedVideo: vi.fn(async (publicId: string) => ({ url: `https://example.com/${publicId}.mp4`, publicId })),
  };
});

vi.mock("../../utils/push", () => ({
  sendPushToUser: vi.fn().mockResolvedValue(undefined),
  notifyInventoryRoles: vi.fn().mockResolvedValue(undefined),
  notifyRoles: vi.fn().mockResolvedValue(undefined),
}));

async function setup() {
  const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
  const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
  const project = await createTestProject({ createdById: manager.user.id });
  const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
  return { worker, activity };
}

describe("evidencias — reintentos de la cola del telefono", () => {
  it("una foto con el mismo clientUploadId no se sube ni se guarda dos veces", async () => {
    const { worker, activity } = await setup();
    const send = () =>
      request(app)
        .post(`/api/activities/${activity.id}/evidences`)
        .set(...authHeader(worker.accessToken))
        .field("description", "Tablero listo")
        .field("clientUploadId", "cola-1234-abcd")
        .attach("image", Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { filename: "foto.jpg", contentType: "image/jpeg" });
    const first = await send();
    expect(first.status).toBe(201);
    const again = await send();
    expect(again.status).toBe(201);
    expect(again.body.evidence.id).toBe(first.body.evidence.id);
    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(await prisma.evidence.count({ where: { activityId: activity.id } })).toBe(1);
  });

  it("un video resubido entero tras cerrar la app conserva el primero y borra la copia", async () => {
    const { worker, activity } = await setup();
    const register = (publicId: string) =>
      request(app)
        .post(`/api/activities/${activity.id}/evidences/video`)
        .set(...authHeader(worker.accessToken))
        .send({ publicId, description: "Luces del patio", clientUploadId: "cola-video-5678" });
    const first = await register("decs/evidences/video-a");
    expect(first.status).toBe(201);
    const again = await register("decs/evidences/video-b");
    expect(again.body.evidence.id).toBe(first.body.evidence.id);
    expect(deleteImage).toHaveBeenCalledWith("decs/evidences/video-b", "video");
    expect(await prisma.evidence.count({ where: { activityId: activity.id } })).toBe(1);
  });
});
