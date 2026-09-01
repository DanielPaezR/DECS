import { EvidenceStatus, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject, createTestUser } from "../../../tests/factories";

async function createEvidence(
  activityId: string,
  uploadedById: string,
  status: EvidenceStatus = EvidenceStatus.PENDIENTE,
  imagePublicId: string | null = null, // sin public_id -> deleteEvidence no intenta tocar Cloudinary
) {
  return prisma.evidence.create({
    data: {
      activityId,
      uploadedById,
      imageUrl: "https://example.com/fake.jpg",
      imagePublicId,
      status,
    },
  });
}

describe("evidences — acceso restringido a la actividad asignada", () => {
  it("un trabajador NO asignado no puede listar evidencias de la actividad (403 ACTIVITY_NOT_ASSIGNED)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const activity = await createTestActivity({ projectId: project.id });

    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .get(`/api/activities/${activity.id}/evidences`)
      .set(...authHeader(outsider.accessToken));

    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("ACTIVITY_NOT_ASSIGNED");
  });

  it("un trabajador asignado SI puede listar evidencias de su actividad", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });

    const res = await request(app)
      .get(`/api/activities/${activity.id}/evidences`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
  });

  it("subir evidencia sin estar asignado rechaza con 403 ANTES de llegar a Cloudinary", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const activity = await createTestActivity({ projectId: project.id });
    const outsider = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .post(`/api/activities/${activity.id}/evidences`)
      .set(...authHeader(outsider.accessToken))
      .field("description", "foto de prueba")
      .attach("image", Buffer.from("fake-image-bytes"), { filename: "foto.jpg", contentType: "image/jpeg" });

    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("ACTIVITY_NOT_ASSIGNED");
  });
});

describe("evidences — borrado (autorizacion delegada al service, sin authorize() en la ruta)", () => {
  it("el autor puede borrar su propia evidencia mientras siga PENDIENTE", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    const evidence = await createEvidence(activity.id, worker.user.id, EvidenceStatus.PENDIENTE);

    const res = await request(app)
      .delete(`/api/evidences/${evidence.id}`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(204);
  });

  it("el autor NO puede borrar su propia evidencia una vez revisada (APROBADA)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    const evidence = await createEvidence(activity.id, worker.user.id, EvidenceStatus.APROBADA);

    const res = await request(app)
      .delete(`/api/evidences/${evidence.id}`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("EVIDENCE_DELETE_FORBIDDEN");
  });

  it("un trabajador NO puede borrar la evidencia de otro trabajador", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const owner = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [owner.user.id] });
    const evidence = await createEvidence(activity.id, owner.user.id, EvidenceStatus.PENDIENTE);

    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .delete(`/api/evidences/${evidence.id}`)
      .set(...authHeader(other.accessToken));

    expect(res.status).toBe(403);
  });

  it("un SUPERVISOR NO puede borrar evidencia ajena (solo ADMINISTRADOR/GERENTE pueden)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const owner = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [owner.user.id] });
    const evidence = await createEvidence(activity.id, owner.user.id, EvidenceStatus.PENDIENTE);

    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });

    const res = await request(app)
      .delete(`/api/evidences/${evidence.id}`)
      .set(...authHeader(supervisor.accessToken));

    expect(res.status).toBe(403);
  });

  it("un ADMINISTRADOR SI puede borrar la evidencia de cualquiera", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const owner = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [owner.user.id] });
    const evidence = await createEvidence(activity.id, owner.user.id, EvidenceStatus.APROBADA);

    const res = await request(app)
      .delete(`/api/evidences/${evidence.id}`)
      .set(...authHeader(manager.accessToken));

    expect(res.status).toBe(204);
  });
});

describe("evidences — imageUrl servida como URL firmada con expiración (access_mode: authenticated)", () => {
  it("una evidencia con imagePublicId devuelve imageUrl firmada (con token), no la URL cruda guardada en base", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    await createEvidence(activity.id, worker.user.id, EvidenceStatus.PENDIENTE, "decs/evidences/fake-public-id");

    const res = await request(app)
      .get(`/api/activities/${activity.id}/evidences`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.evidences).toHaveLength(1);
    expect(res.body.evidences[0].imageUrl).toContain("__cld_token__=");
    expect(res.body.evidences[0].imageUrl).not.toBe("https://example.com/fake.jpg");
  });

  it("una evidencia sembrada antes de la migración a Cloudinary (sin imagePublicId) conserva su imageUrl original", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });
    await createEvidence(activity.id, worker.user.id, EvidenceStatus.PENDIENTE, null);

    const res = await request(app)
      .get(`/api/activities/${activity.id}/evidences`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.evidences[0].imageUrl).toBe("https://example.com/fake.jpg");
  });
});
