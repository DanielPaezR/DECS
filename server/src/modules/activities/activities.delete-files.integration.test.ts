import { MediaType, Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { prisma } from "../../config/prisma";
import { deleteImage } from "../../config/storage";
import { createTestActivity, createTestProject, createTestUser } from "../../../tests/factories";
import { deleteActivity } from "./activities.service";

vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return { ...actual, deleteImage: vi.fn().mockResolvedValue(undefined) };
});

describe("borrar una actividad borra tambien sus archivos de Cloudinary", () => {
  it("borra las fotos y videos de sus evidencias y la imagen de referencia", async () => {
    vi.mocked(deleteImage).mockClear();
    const { user: manager } = await createTestUser({ role: Role.GERENTE });
    const project = await createTestProject({ createdById: manager.id });
    const activity = await createTestActivity({ projectId: project.id });
    await prisma.activity.update({
      where: { id: activity.id },
      data: {
        referenceImageUrl: "https://res.cloudinary.com/test/video/upload/decs/activities/ref.mp4",
        referenceImagePublicId: "decs/activities/ref",
        referenceMediaType: MediaType.VIDEO,
      },
    });
    await prisma.evidence.createMany({
      data: [
        {
          activityId: activity.id,
          uploadedById: manager.id,
          imageUrl: "https://res.cloudinary.com/test/image/upload/decs/evidences/foto.jpg",
          imagePublicId: "decs/evidences/foto",
          mediaType: MediaType.IMAGEN,
        },
        {
          activityId: activity.id,
          uploadedById: manager.id,
          imageUrl: "https://res.cloudinary.com/test/video/upload/decs/evidences/clip.mp4",
          imagePublicId: "decs/evidences/clip",
          mediaType: MediaType.VIDEO,
        },
        // Archivo ya liberado: no queda nada que borrar en Cloudinary.
        { activityId: activity.id, uploadedById: manager.id, imageUrl: "", imagePublicId: null },
      ],
    });

    await deleteActivity(activity.id);

    expect(await prisma.activity.findUnique({ where: { id: activity.id } })).toBeNull();
    expect(await prisma.evidence.count({ where: { activityId: activity.id } })).toBe(0);
    expect(vi.mocked(deleteImage).mock.calls).toEqual(
      expect.arrayContaining([
        ["decs/activities/ref", "video"],
        ["decs/evidences/foto", "image"],
        ["decs/evidences/clip", "video"],
      ]),
    );
    expect(vi.mocked(deleteImage)).toHaveBeenCalledTimes(3);
  });

  it("si Cloudinary falla, la actividad se borra igual", async () => {
    vi.mocked(deleteImage).mockClear().mockRejectedValueOnce(new Error("Cloudinary caido"));
    const { user: manager } = await createTestUser({ role: Role.GERENTE });
    const project = await createTestProject({ createdById: manager.id });
    const activity = await createTestActivity({ projectId: project.id });
    await prisma.evidence.create({
      data: {
        activityId: activity.id,
        uploadedById: manager.id,
        imageUrl: "https://res.cloudinary.com/test/image/upload/decs/evidences/otra.jpg",
        imagePublicId: "decs/evidences/otra",
        mediaType: MediaType.IMAGEN,
      },
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(deleteActivity(activity.id)).resolves.toBeUndefined();

    expect(await prisma.activity.findUnique({ where: { id: activity.id } })).toBeNull();
    expect(errorLog).toHaveBeenCalled();
    errorLog.mockRestore();
  });
});
