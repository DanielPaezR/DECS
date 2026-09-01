import { AgendaEventType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createTestUser } from "../../../tests/factories";

const DAY_START = new Date("2026-03-10T00:00:00.000Z");
const DAY_END = new Date("2026-03-10T23:59:59.000Z");

function eventPayload(overrides: Record<string, unknown> = {}) {
  return {
    title: "Reunion de obra",
    startAt: "2026-03-10T14:00:00.000Z",
    type: AgendaEventType.REUNION,
    ...overrides,
  };
}

describe("agenda-events — visibilidad por rol", () => {
  it("ADMINISTRADOR/GERENTE ven TODOS los eventos del rango, incluso privados de otros", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });

    await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisor.accessToken))
      .send(eventPayload({ title: "Evento privado del supervisor" }));

    const res = await request(app)
      .get("/api/agenda-events")
      .query({ from: DAY_START.toISOString(), to: DAY_END.toISOString() })
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.events.map((e: { title: string }) => e.title)).toContain("Evento privado del supervisor");
  });

  it("un SUPERVISOR NO ve el evento privado de otro SUPERVISOR (sin participantes, sin ser el creador)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisorA = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const supervisorB = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    void admin;

    await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisorA.accessToken))
      .send(eventPayload({ title: "Evento privado de A" }));

    const res = await request(app)
      .get("/api/agenda-events")
      .query({ from: DAY_START.toISOString(), to: DAY_END.toISOString() })
      .set(...authHeader(supervisorB.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.events).toHaveLength(0);
  });

  it("un SUPERVISOR SI ve un evento donde quedo agregado como participante, aunque no sea el creador", async () => {
    const supervisorA = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const supervisorB = await createAndLoginUser(app, { role: Role.SUPERVISOR });

    await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisorA.accessToken))
      .send(eventPayload({ title: "Evento con B como participante", participantIds: [supervisorB.user.id] }));

    const res = await request(app)
      .get("/api/agenda-events")
      .query({ from: DAY_START.toISOString(), to: DAY_END.toISOString() })
      .set(...authHeader(supervisorB.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.events).toHaveLength(1);
  });

  it("TRABAJADOR_CAMPO puede leer la agenda (solo lectura) pero recibe 403 al intentar crear un evento", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const listRes = await request(app)
      .get("/api/agenda-events")
      .query({ from: DAY_START.toISOString(), to: DAY_END.toISOString() })
      .set(...authHeader(worker.accessToken));
    expect(listRes.status).toBe(200);

    const createRes = await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(worker.accessToken))
      .send(eventPayload());
    expect(createRes.status).toBe(403);
  });
});

describe("agenda-events — edicion (creador propio, o ADMINISTRADOR/GERENTE)", () => {
  it("el SUPERVISOR creador SI puede editar su propio evento", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const createRes = await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisor.accessToken))
      .send(eventPayload());
    const eventId = createRes.body.event.id;

    const res = await request(app)
      .patch(`/api/agenda-events/${eventId}`)
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "Titulo actualizado" });

    expect(res.status).toBe(200);
    expect(res.body.event.title).toBe("Titulo actualizado");
  });

  it("otro SUPERVISOR (no creador) NO puede editar el evento (403 AGENDA_EVENT_EDIT_FORBIDDEN)", async () => {
    const supervisorA = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const supervisorB = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const createRes = await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisorA.accessToken))
      .send(eventPayload());
    const eventId = createRes.body.event.id;

    const res = await request(app)
      .patch(`/api/agenda-events/${eventId}`)
      .set(...authHeader(supervisorB.accessToken))
      .send({ title: "intento ajeno" });

    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("AGENDA_EVENT_EDIT_FORBIDDEN");
  });

  it("un ADMINISTRADOR SI puede editar el evento de cualquiera", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const createRes = await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisor.accessToken))
      .send(eventPayload());
    const eventId = createRes.body.event.id;

    const res = await request(app)
      .patch(`/api/agenda-events/${eventId}`)
      .set(...authHeader(admin.accessToken))
      .send({ title: "editado por admin" });

    expect(res.status).toBe(200);
  });

  it("editar sin mandar participantIds vacia la lista de participantes (reemplazo completo, comportamiento intencional documentado en el validator)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const createRes = await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisor.accessToken))
      .send(eventPayload({ participantIds: [worker.id] }));
    expect(createRes.body.event.participants).toHaveLength(1);
    const eventId = createRes.body.event.id;

    const res = await request(app)
      .patch(`/api/agenda-events/${eventId}`)
      .set(...authHeader(supervisor.accessToken))
      .send({ title: "sin participantIds en el body" });

    expect(res.status).toBe(200);
    expect(res.body.event.participants).toHaveLength(0);
  });
});

describe("agenda-events — validacion de fechas", () => {
  it("rechaza crear un evento con endAt anterior a startAt", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });

    const res = await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisor.accessToken))
      .send(eventPayload({ endAt: "2026-03-10T10:00:00.000Z" })); // antes que startAt (14:00)

    expect(res.status).toBe(400);
  });
});

describe("agenda-events — participantes deben ser usuarios activos", () => {
  it("rechaza agregar como participante a un usuario desactivado", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: inactiveWorker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, isActive: false });

    const res = await request(app)
      .post("/api/agenda-events")
      .set(...authHeader(supervisor.accessToken))
      .send(eventPayload({ participantIds: [inactiveWorker.id] }));

    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("AGENDA_EVENT_INVALID_PARTICIPANT");
  });
});
