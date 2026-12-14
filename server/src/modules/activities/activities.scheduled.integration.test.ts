import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject } from "../../../tests/factories";

describe("GET /activities/scheduled con filtro de trabajador", () => {
  it("gestion ve solo las actividades asignadas al trabajador elegido", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const w1 = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const w2 = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: manager.user.id });
    const day = new Date("2026-12-14T15:00:00Z");
    const mine = await createTestActivity({ projectId: project.id, assignedUserIds: [w1.user.id] });
    const other = await createTestActivity({ projectId: project.id, assignedUserIds: [w2.user.id] });
    await prisma.activity.updateMany({ where: { id: { in: [mine.id, other.id] } }, data: { scheduledDate: day } });
    const range = { from: "2026-12-14T00:00:00Z", to: "2026-12-15T00:00:00Z" };

    const all = await request(app).get("/api/activities/scheduled").query(range).set(...authHeader(manager.accessToken));
    const allIds = all.body.activities.map((a: { id: string }) => a.id);
    expect(allIds).toEqual(expect.arrayContaining([mine.id, other.id]));

    const filtered = await request(app)
      .get("/api/activities/scheduled")
      .query({ ...range, userId: w1.user.id })
      .set(...authHeader(manager.accessToken));
    const ids = filtered.body.activities.map((a: { id: string }) => a.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(other.id);

    // Un trabajador no puede usar el filtro para ver las de otro.
    const sneaky = await request(app)
      .get("/api/activities/scheduled")
      .query({ ...range, userId: w2.user.id })
      .set(...authHeader(w1.accessToken));
    expect(sneaky.body.activities.map((a: { id: string }) => a.id)).not.toContain(other.id);
  });
});
