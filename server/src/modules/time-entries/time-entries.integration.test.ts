import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

describe("time-entries — quien puede marcar horario (todos menos Gerente)", () => {
  it("un MERCADERISTA SI puede marcar ENTRADA (antes solo Trabajador de Campo/Supervisor lo veian en la UI, el backend nunca lo bloqueo)", async () => {
    const merchandiser = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const res = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(merchandiser.accessToken))
      .send({ type: "ENTRADA" });

    expect(res.status).toBe(201);
    expect(res.body.timeEntry.type).toBe("ENTRADA");
  });

  it("un ADMINISTRADOR SI puede marcar ENTRADA", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(admin.accessToken))
      .send({ type: "ENTRADA" });

    expect(res.status).toBe(201);
  });

  it("un GERENTE hoy TODAVIA puede marcar via API (el backend nunca tuvo esta restriccion; la exclusion de Gerente es solo de UI por ahora, pendiente confirmar si tambien se bloquea a nivel de API)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.GERENTE });

    const res = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(manager.accessToken))
      .send({ type: "ENTRADA" });

    expect(res.status).toBe(201);
  });
});

describe("time-entries — GET /summary (usado por Mapa del equipo) ahora incluye todos los roles que marcan", () => {
  it("el resumen para un manager incluye punches de Mercaderista y Administrador, no solo Trabajador de Campo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const merchandiser = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    await request(app)
      .post("/api/time-entries")
      .set(...authHeader(merchandiser.accessToken))
      .send({ type: "ENTRADA" });

    const res = await request(app).get("/api/time-entries/summary").set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    const userIds = res.body.summary.map((s: { user: { id: string } }) => s.user.id);
    expect(userIds).toContain(merchandiser.user.id);
  });
});
