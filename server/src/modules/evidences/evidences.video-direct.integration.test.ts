import { Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject } from "../../../tests/factories";

vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    findUploadedVideo: vi.fn(async (publicId: string) =>
      publicId.endsWith("no-existe") ? null : { url: `https://res.cloudinary.com/test/video/upload/${publicId}.mp4`, publicId },
    ),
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
  const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
  const project = await createTestProject({ createdById: manager.user.id });
  const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
  return { worker, outsider, activity };
}

describe("evidencias — video directo a Cloudinary en pedazos", () => {
  it("el asignado recibe la firma (sin el secreto) y registra el video subido; un reintento no duplica", async () => {
    const { worker, activity } = await setup();
    const sign = await request(app)
      .post(`/api/activities/${activity.id}/evidences/video-upload`)
      .set(...authHeader(worker.accessToken));
    expect(sign.status).toBe(200);
    expect(sign.body.upload.signature).toMatch(/^[a-f0-9]{40}$/);
    expect(sign.body.upload.folder).toBe("decs/evidences");
    expect(sign.body.upload.uploadUrl).toContain("/video/upload");
    expect(JSON.stringify(sign.body)).not.toContain(process.env.CLOUDINARY_API_SECRET ?? "nunca");

    const body = { publicId: "decs/evidences/abc123", description: "Video del tablero" };
    const first = await request(app)
      .post(`/api/activities/${activity.id}/evidences/video`)
      .set(...authHeader(worker.accessToken))
      .send(body);
    expect(first.status).toBe(201);
    expect(first.body.evidence.mediaType).toBe("VIDEO");
    expect(first.body.evidence.imageUrl).toContain("abc123");

    const again = await request(app)
      .post(`/api/activities/${activity.id}/evidences/video`)
      .set(...authHeader(worker.accessToken))
      .send(body);
    expect(again.body.evidence.id).toBe(first.body.evidence.id);
  });

  it("rechaza a quien no esta asignado, videos fuera de la carpeta y videos que no existen", async () => {
    const { worker, outsider, activity } = await setup();
    const forbidden = await request(app)
      .post(`/api/activities/${activity.id}/evidences/video-upload`)
      .set(...authHeader(outsider.accessToken));
    expect(forbidden.status).toBe(403);

    const otherFolder = await request(app)
      .post(`/api/activities/${activity.id}/evidences/video`)
      .set(...authHeader(worker.accessToken))
      .send({ publicId: "decs/profiles/x", description: "x" });
    expect(otherFolder.status).toBe(400);

    const missing = await request(app)
      .post(`/api/activities/${activity.id}/evidences/video`)
      .set(...authHeader(worker.accessToken))
      .send({ publicId: "decs/evidences/no-existe", description: "x" });
    expect(missing.status).toBe(400);
  });
});
