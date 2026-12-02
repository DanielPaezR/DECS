import { Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createInventoryItem, createTestUser } from "../../../tests/factories";

vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: vi.fn().mockResolvedValue({ url: "https://res.cloudinary.com/test/tool-incident.jpg", publicId: "decs/tool-incidents/x" }),
  };
});


async function assignTool(mercaderistaToken: string, itemId: string, userId: string) {
  const res = await request(app)
    .post("/api/tool-assignments")
    .set(...authHeader(mercaderistaToken))
    .send({ itemId, userId });
  return res.body.assignment.id as string;
}

describe("tool-incident-reports — ownership del dueño, con override para managers", () => {
  it("el dueño de la herramienta puede reportar un daño/perdida sobre su propia asignacion", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const assignmentId = await assignTool(mercaderista.accessToken, item.id, worker.user.id);

    const res = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(worker.accessToken))
      .field("toolAssignmentId", assignmentId).field("type", "DANIO").field("description", "Se rompio el mango").attach("photo", Buffer.from("img"), { filename: "danio.jpg", contentType: "image/jpeg" });
    expect(res.status).toBe(201);
  });

  it("un trabajador NO puede reportar sobre una herramienta asignada a otro", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const assignmentId = await assignTool(mercaderista.accessToken, item.id, owner.id);

    const res = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(other.accessToken))
      .send({ toolAssignmentId: assignmentId, type: "PERDIDA", description: "x" });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("TOOL_NOT_ASSIGNED_TO_YOU");
  });

  it("un SUPERVISOR SI puede reportar sobre la herramienta de otro (rol de override, aunque no gestiona inventario)", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const { user: owner } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const assignmentId = await assignTool(mercaderista.accessToken, item.id, owner.id);

    const res = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(supervisor.accessToken))
      .field("toolAssignmentId", assignmentId).field("type", "DANIO").field("description", "x").attach("photo", Buffer.from("img"), { filename: "danio.jpg", contentType: "image/jpeg" });
    expect(res.status).toBe(201);
  });

  it("ese mismo SUPERVISOR NO puede resolver el reporte (resolve exige INVENTORY_ROLES, que no incluye Supervisor)", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const assignmentId = await assignTool(mercaderista.accessToken, item.id, worker.user.id);

    const reportRes = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(worker.accessToken))
      .field("toolAssignmentId", assignmentId).field("type", "DANIO").field("description", "x").attach("photo", Buffer.from("img"), { filename: "danio.jpg", contentType: "image/jpeg" });

    const res = await request(app)
      .patch(`/api/tool-incident-reports/${reportRes.body.report.id}/resolve`)
      .set(...authHeader(supervisor.accessToken))
      .send({ resolutionNote: "reparado" });
    expect(res.status).toBe(403);
  });

  it("MERCADERISTA SI puede resolver, y una segunda resolucion rechaza (ya resuelto)", async () => {
    const item = await createInventoryItem();
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const assignmentId = await assignTool(mercaderista.accessToken, item.id, worker.user.id);

    const reportRes = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(worker.accessToken))
      .field("toolAssignmentId", assignmentId).field("type", "DANIO").field("description", "x").attach("photo", Buffer.from("img"), { filename: "danio.jpg", contentType: "image/jpeg" });

    const resolveRes = await request(app)
      .patch(`/api/tool-incident-reports/${reportRes.body.report.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ resolutionNote: "reparado" });
    expect(resolveRes.status).toBe(200);

    const secondRes = await request(app)
      .patch(`/api/tool-incident-reports/${reportRes.body.report.id}/resolve`)
      .set(...authHeader(mercaderista.accessToken))
      .send({ resolutionNote: "otra vez" });
    expect(secondRes.status).toBe(403);
    expect(secondRes.body.errorCode).toBe("TOOL_INCIDENT_ALREADY_RESOLVED");
  });
});

describe("tool-incident-reports — foto de la herramienta", () => {
  it("reportar un DAÑO sin foto se rechaza; con foto queda guardada; una PERDIDA no la exige", async () => {
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const item = await createInventoryItem({ type: "HERRAMIENTA" as never });
    const assigned = await request(app)
      .post("/api/tool-assignments")
      .set(...authHeader(mercaderista.accessToken))
      .send({ itemId: item.id, userId: worker.user.id });
    await request(app).patch(`/api/tool-assignments/${assigned.body.assignment.id}/accept`).set(...authHeader(worker.accessToken)).send({ approved: true });
    const id = assigned.body.assignment.id;

    const noPhoto = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(worker.accessToken))
      .send({ toolAssignmentId: id, type: "DANIO", description: "no prende" });
    expect(noPhoto.status).toBe(400);
    expect(noPhoto.body.errorCode).toBe("IMAGE_REQUIRED");

    const withPhoto = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(worker.accessToken))
      .field("toolAssignmentId", id)
      .field("type", "DANIO")
      .field("description", "no prende")
      .attach("photo", Buffer.from("img"), { filename: "danio.jpg", contentType: "image/jpeg" });
    expect(withPhoto.status).toBe(201);
    expect(withPhoto.body.report.photoUrl).toContain("tool-incident");

    const lost = await request(app)
      .post("/api/tool-incident-reports")
      .set(...authHeader(worker.accessToken))
      .send({ toolAssignmentId: id, type: "PERDIDA", description: "se quedo en la obra" });
    expect(lost.status).toBe(201);
  });
});
