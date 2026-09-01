import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createInventoryItem, createTestUser } from "../../../tests/factories";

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
      .send({ toolAssignmentId: assignmentId, type: "DANIO", description: "Se rompio el mango" });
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
      .send({ toolAssignmentId: assignmentId, type: "DANIO", description: "x" });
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
      .send({ toolAssignmentId: assignmentId, type: "DANIO", description: "x" });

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
      .send({ toolAssignmentId: assignmentId, type: "DANIO", description: "x" });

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
