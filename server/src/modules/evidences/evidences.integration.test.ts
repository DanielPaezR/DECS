import { EvidenceStatus, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject, createTestUser } from "../../../tests/factories";

async function createEvidence(activityId: string, uploadedById: string, status: EvidenceStatus = EvidenceStatus.PENDIENTE) {
  return prisma.evidence.create({
    data: {
      activityId,
      uploadedById,
      imageUrl: "https://example.com/fake.jpg",
      imagePublicId: null, // sin public_id -> deleteEvidence no intenta tocar Cloudinary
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

describe("evidencias — liberar espacio (borrar el archivo de las aprobadas, queda el registro)", () => {
  it("solo las aprobadas; el registro queda con mediaDeletedAt; un tecnico no puede", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: supervisor.user.id });
    const activity = await createTestActivity({ projectId: project.id });
    const approved = await createEvidence(activity.id, worker.user.id, EvidenceStatus.APROBADA);
    const pending = await createEvidence(activity.id, worker.user.id, EvidenceStatus.PENDIENTE);

    const byWorker = await request(app)
      .post("/api/evidences/purge-media")
      .set(...authHeader(worker.accessToken))
      .send({ evidenceIds: [approved.id] });
    expect(byWorker.status).toBe(403);

    const res = await request(app)
      .post("/api/evidences/purge-media")
      .set(...authHeader(supervisor.accessToken))
      .send({ evidenceIds: [approved.id, pending.id] });
    expect(res.status).toBe(200);
    expect(res.body.purged).toBe(1);

    const after = await prisma.evidence.findUniqueOrThrow({ where: { id: approved.id } });
    expect(after.mediaDeletedAt).not.toBeNull();
    expect(after.imageUrl).toBe("");
    expect(after.status).toBe("APROBADA");
    expect((await prisma.evidence.findUniqueOrThrow({ where: { id: pending.id } })).mediaDeletedAt).toBeNull();
  });
});
