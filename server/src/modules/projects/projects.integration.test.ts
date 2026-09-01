import { ProjectPropertyType, ProjectWorkType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createTestActivity, createTestProject } from "../../../tests/factories";

function projectPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: "Proyecto de prueba",
    address: "Calle Falsa 123",
    propertyType: ProjectPropertyType.RESIDENCIAL,
    workType: ProjectWorkType.INSTALACION_NUEVA,
    ...overrides,
  };
}

describe("projects — visibilidad por rol", () => {
  it("un TRABAJADOR_CAMPO solo ve proyectos donde tiene una actividad asignada", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const assignedProject = await createTestProject({ createdById: admin.user.id, name: "Proyecto asignado" });
    await createTestActivity({ projectId: assignedProject.id, assignedUserIds: [worker.user.id] });
    await createTestProject({ createdById: admin.user.id, name: "Proyecto ajeno" });

    const res = await request(app).get("/api/projects").set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.projects).toHaveLength(1);
    expect(res.body.projects[0].name).toBe("Proyecto asignado");
  });

  it("un ADMINISTRADOR ve todos los proyectos", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    await createTestProject({ createdById: admin.user.id, name: "Proyecto A" });
    await createTestProject({ createdById: admin.user.id, name: "Proyecto B" });

    const res = await request(app).get("/api/projects").set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.projects.length).toBeGreaterThanOrEqual(2);
  });

  it("un TRABAJADOR_CAMPO SI puede leer /api/projects aunque no tenga la feature PROYECTOS habilitada (bypass del gate para su rol)", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app).get("/api/projects").set(...authHeader(worker.accessToken));
    expect(res.status).toBe(200);
  });
});

describe("projects — creacion/edicion exclusiva de MANAGERS", () => {
  it("un TRABAJADOR_CAMPO recibe 403 al intentar crear un proyecto", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .post("/api/projects")
      .set(...authHeader(worker.accessToken))
      .send(projectPayload());
    expect(res.status).toBe(403);
  });

  it("un ADMINISTRADOR SI puede crear un proyecto", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const res = await request(app)
      .post("/api/projects")
      .set(...authHeader(admin.accessToken))
      .send(projectPayload());
    expect(res.status).toBe(201);
    expect(res.body.project.name).toBe("Proyecto de prueba");
  });

  it("crear un proyecto con clientId inexistente devuelve 400 CLIENT_NOT_FOUND (no un 500 crudo)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const res = await request(app)
      .post("/api/projects")
      .set(...authHeader(admin.accessToken))
      .send(projectPayload({ clientId: "cliente-que-no-existe" }));
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("CLIENT_NOT_FOUND");
  });
});

describe("projects — borrado bloqueado por actividades", () => {
  it("un proyecto CON actividades no se puede borrar (409 PROJECT_HAS_ACTIVITIES)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });
    await createTestActivity({ projectId: project.id });

    const res = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("PROJECT_HAS_ACTIVITIES");
  });

  it("un proyecto SIN actividades se borra sin problema", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });

    const res = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(204);
  });

  it("un SUPERVISOR recibe 403 al intentar borrar (solo ADMINISTRADOR/GERENTE)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const project = await createTestProject({ createdById: admin.user.id });

    const res = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set(...authHeader(supervisor.accessToken));

    expect(res.status).toBe(403);
  });
});

describe("projects — 404 en proyecto inexistente", () => {
  it("GET de un proyecto inexistente devuelve 404 PROJECT_NOT_FOUND", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const res = await request(app).get("/api/projects/no-existe").set(...authHeader(admin.accessToken));
    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe("PROJECT_NOT_FOUND");
  });

  it("un TRABAJADOR_CAMPO sin actividad asignada recibe 404 al pedir un proyecto ajeno (visibilityWhere lo excluye, no 403)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: admin.user.id });

    const res = await request(app).get(`/api/projects/${project.id}`).set(...authHeader(worker.accessToken));
    expect(res.status).toBe(404);
  });
});
