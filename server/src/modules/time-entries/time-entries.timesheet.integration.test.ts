import { PunchType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestUser } from "../../../tests/factories";
import { getHoursReportData } from "./time-entries.export";

// Aruba esta fija en UTC-4: 08:00 en Aruba = 12:00Z.
function arubaLocalToUtc(dateStr: string, hhmm: string): Date {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return new Date(`${dateStr}T${String(hours + 4).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00.000Z`);
}

async function punch(userId: string, dateStr: string, type: PunchType, hhmm: string) {
  return prisma.timeEntry.create({ data: { userId, type, timestamp: arubaLocalToUtc(dateStr, hhmm) } });
}

describe("time-entries — GET /summary devuelve el detalle por dia (byDay) para la hoja de horas", () => {
  it("separa las horas de cada dia con su clasificacion normal/extra y las marcaciones de ese dia", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Ana" });
    await punch(worker.id, "2026-08-03", PunchType.ENTRADA, "08:00");
    await punch(worker.id, "2026-08-03", PunchType.SALIDA, "16:00");
    await punch(worker.id, "2026-08-04", PunchType.ENTRADA, "07:00");
    await punch(worker.id, "2026-08-04", PunchType.SALIDA, "17:00");
    await punch(worker.id, "2026-08-05", PunchType.ENTRADA, "08:00"); // sesion abierta

    const res = await request(app)
      .get("/api/time-entries/summary?from=2026-08-03T04:00:00.000Z&to=2026-08-06T04:00:00.000Z")
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    const bucket = res.body.summary.find((b: { user: { id: string } }) => b.user.id === worker.id);
    const days = bucket.byDay.map((d: Record<string, unknown>) => ({
      date: d.date,
      totalMinutes: d.totalMinutes,
      normalMinutes: d.normalMinutes,
      overtimeMinutes: d.overtimeMinutes,
      hasOpenEntry: d.hasOpenEntry,
      entryCount: (d.entries as unknown[]).length,
    }));
    expect(days).toEqual([
      { date: "2026-08-03", totalMinutes: 480, normalMinutes: 480, overtimeMinutes: 0, hasOpenEntry: false, entryCount: 2 },
      { date: "2026-08-04", totalMinutes: 600, normalMinutes: 480, overtimeMinutes: 120, hasOpenEntry: false, entryCount: 2 },
      { date: "2026-08-05", totalMinutes: 0, normalMinutes: 0, overtimeMinutes: 0, hasOpenEntry: true, entryCount: 1 },
    ]);
  });

  it("una sesion que cruza medianoche cuenta (con su SALIDA) en el dia en que empezo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    await prisma.timeEntry.create({
      data: { userId: worker.id, type: PunchType.ENTRADA, timestamp: new Date("2026-08-04T02:00:00.000Z") }, // 22:00 del 03 en Aruba
    });
    await prisma.timeEntry.create({
      data: { userId: worker.id, type: PunchType.SALIDA, timestamp: new Date("2026-08-04T06:00:00.000Z") }, // 02:00 del 04 en Aruba
    });

    const res = await request(app)
      .get("/api/time-entries/summary?from=2026-08-03T04:00:00.000Z&to=2026-08-05T04:00:00.000Z")
      .set(...authHeader(admin.accessToken));

    const bucket = res.body.summary.find((b: { user: { id: string } }) => b.user.id === worker.id);
    expect(bucket.byDay).toHaveLength(1);
    expect(bucket.byDay[0]).toMatchObject({ date: "2026-08-03", totalMinutes: 240 });
    expect(bucket.byDay[0].entries).toHaveLength(2);
  });
});

describe("time-entries — POST /manual (agregar una marcacion que falto, con motivo)", () => {
  it("ADMINISTRADOR y GERENTE pueden; queda marcada como manual con quien la cargo y el motivo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const gerente = await createAndLoginUser(app, { role: Role.GERENTE });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: worker2 } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const entrada = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({ userId: worker.id, type: "ENTRADA", timestamp: arubaLocalToUtc("2026-08-03", "08:00").toISOString(), reason: "Olvido marcar" });
    expect(entrada.status).toBe(201);
    expect(entrada.body.timeEntry).toMatchObject({
      type: "ENTRADA",
      source: "MANUAL",
      editReason: "Olvido marcar",
      originalTimestamp: null,
      editedBy: { id: admin.user.id },
    });

    const salida = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(gerente.accessToken))
      .send({ userId: worker.id, type: "SALIDA", timestamp: arubaLocalToUtc("2026-08-03", "16:30").toISOString(), reason: "Se quedo sin bateria" });
    expect(salida.status).toBe(201);

    const summary = await request(app)
      .get("/api/time-entries/summary?from=2026-08-03T04:00:00.000Z&to=2026-08-04T04:00:00.000Z")
      .set(...authHeader(admin.accessToken));
    const bucket = summary.body.summary.find((b: { user: { id: string } }) => b.user.id === worker.id);
    expect(bucket.totalMinutes).toBe(510);
    expect(bucket.byDay[0].entries.map((e: { type: string }) => e.type)).toEqual(["ENTRADA", "SALIDA"]);
    expect(summary.body.summary.some((b: { user: { id: string } }) => b.user.id === worker2.id)).toBe(false);
  });

  it("exige motivo, y solo ADMINISTRADOR/GERENTE (ni SUPERVISOR ni el propio trabajador)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const body = { userId: worker.user.id, type: "ENTRADA", timestamp: arubaLocalToUtc("2026-08-03", "08:00").toISOString() };

    const noReason = await request(app).post("/api/time-entries/manual").set(...authHeader(admin.accessToken)).send(body);
    expect(noReason.status).toBe(400);

    for (const actor of [supervisor, worker]) {
      const res = await request(app)
        .post("/api/time-entries/manual")
        .set(...authHeader(actor.accessToken))
        .send({ ...body, reason: "x" });
      expect(res.status).toBe(403);
    }
  });

  it("rechaza una marcacion que rompe la secuencia del dia (ej. SALIDA sin ENTRADA, o ENTRADA doble)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    await punch(worker.id, "2026-08-03", PunchType.ENTRADA, "08:00");

    const exitBeforeEntry = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({ userId: worker.id, type: "SALIDA", timestamp: arubaLocalToUtc("2026-08-03", "07:00").toISOString(), reason: "x" });
    expect(exitBeforeEntry.status).toBe(409);
    expect(exitBeforeEntry.body.errorCode).toBe("MANUAL_PUNCH_INVALID_SEQUENCE");

    const doubleEntry = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({ userId: worker.id, type: "ENTRADA", timestamp: arubaLocalToUtc("2026-08-03", "09:00").toISOString(), reason: "x" });
    expect(doubleEntry.status).toBe(409);
    expect(await prisma.timeEntry.count({ where: { userId: worker.id } })).toBe(1);
  });

  it("no se le puede cargar horario a un usuario que no marca (GERENTE) ni a uno inexistente", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: gerente } = await createTestUser({ role: Role.GERENTE });
    const timestamp = arubaLocalToUtc("2026-08-03", "08:00").toISOString();

    const toGerente = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({ userId: gerente.id, type: "ENTRADA", timestamp, reason: "x" });
    expect(toGerente.status).toBe(400);
    expect(toGerente.body.errorCode).toBe("USER_CANNOT_PUNCH_TIME");

    const toGhost = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({ userId: "no-existe", type: "ENTRADA", timestamp, reason: "x" });
    expect(toGhost.status).toBe(404);
  });
});

describe("time-entries — informe de horas en Excel (todos o un trabajador)", () => {
  it("una fila por trabajador y dia con entrada, almuerzo, salida y horas; el filtro por trabajador deja solo el suyo", async () => {
    const { user: ana } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Ana" });
    const { user: beto } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Beto" });
    await punch(ana.id, "2026-08-03", PunchType.ENTRADA, "08:00");
    await punch(ana.id, "2026-08-03", PunchType.ALMUERZO_INICIO, "12:00");
    await punch(ana.id, "2026-08-03", PunchType.ALMUERZO_FIN, "13:00");
    await punch(ana.id, "2026-08-03", PunchType.SALIDA, "17:00");
    await punch(beto.id, "2026-08-04", PunchType.ENTRADA, "07:00");
    await punch(beto.id, "2026-08-04", PunchType.SALIDA, "17:00");

    const all = await getHoursReportData({ from: "2026-08-03", to: "2026-08-04" });
    expect(all.detailRows).toEqual([
      ["Ana", "2026-08-03", "08:00", "12:00", "13:00", "17:00", "8.00", "0.00", "8.00", ""],
      ["Beto", "2026-08-04", "07:00", "—", "—", "17:00", "8.00", "2.00", "10.00", ""],
    ]);
    expect(all.summaryRows).toEqual([
      ["Ana", "8.00", "0.00", "8.00", "1"],
      ["Beto", "8.00", "2.00", "10.00", "1"],
    ]);

    const onlyAna = await getHoursReportData({ from: "2026-08-03", to: "2026-08-04", userId: ana.id });
    expect(onlyAna.detailRows.map((row) => row[0])).toEqual(["Ana"]);
  });

  it("marca como 'Editada' las marcaciones corregidas por un administrador", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: ana } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Ana" });
    await punch(ana.id, "2026-08-03", PunchType.ENTRADA, "08:00");
    await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({ userId: ana.id, type: "SALIDA", timestamp: arubaLocalToUtc("2026-08-03", "16:00").toISOString(), reason: "Olvido salir" });

    const data = await getHoursReportData({ from: "2026-08-03", to: "2026-08-03" });
    expect(data.detailRows[0][9]).toBe("Sí");
  });

  it("GET /export: ADMINISTRADOR recibe un .xlsx; SUPERVISOR 403; rango invertido 400", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const query = "?from=2026-08-01&to=2026-08-15";

    const ok = await request(app).get(`/api/time-entries/export${query}`).set(...authHeader(admin.accessToken)).buffer(true);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toContain("spreadsheetml.sheet");

    const denied = await request(app).get(`/api/time-entries/export${query}`).set(...authHeader(supervisor.accessToken));
    expect(denied.status).toBe(403);

    const inverted = await request(app)
      .get("/api/time-entries/export?from=2026-08-15&to=2026-08-01")
      .set(...authHeader(admin.accessToken));
    expect(inverted.status).toBe(400);
  });
});

describe("time-entries — POST /manual con una jornada vieja sin salida", () => {
  it("una ENTRADA de dias anteriores sin SALIDA no impide completar otro dia (ej. agregar la SALIDA que falto)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Brandon" });
    // Jornada vieja que quedo abierta (se olvido la salida).
    await punch(worker.id, "2026-11-20", PunchType.ENTRADA, "07:10");
    // El dia a completar: entrada y almuerzo ya marcados, falta la salida.
    await punch(worker.id, "2026-11-26", PunchType.ENTRADA, "07:00");
    await punch(worker.id, "2026-11-26", PunchType.ALMUERZO_INICIO, "12:30");
    await punch(worker.id, "2026-11-26", PunchType.ALMUERZO_FIN, "13:36");

    const res = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({
        userId: worker.id,
        type: "SALIDA",
        timestamp: arubaLocalToUtc("2026-11-26", "16:00").toISOString(),
        reason: "Se olvido marcar la salida",
      });

    expect(res.status).toBe(201);
  });

  it("una sesion nocturna abierta desde el dia anterior se sigue pudiendo cerrar con la SALIDA de la madrugada", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Nocturno" });
    await punch(worker.id, "2026-11-24", PunchType.ENTRADA, "19:00");

    const res = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({
        userId: worker.id,
        type: "SALIDA",
        timestamp: arubaLocalToUtc("2026-11-25", "05:00").toISOString(),
        reason: "Salida de madrugada",
      });

    expect(res.status).toBe(201);
  });
});

describe("time-entries — GET /summary cuenta en vivo la jornada abierta de hoy", () => {
  it("una jornada abierta hace 3h (con 30m de almuerzo) muestra ~2h30m en vivo, sin sumar al total que usa la nomina", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "EnVivo" });
    const now = Date.now();
    await prisma.timeEntry.createMany({
      data: [
        { userId: worker.id, type: PunchType.ENTRADA, timestamp: new Date(now - 180 * 60000) },
        { userId: worker.id, type: PunchType.ALMUERZO_INICIO, timestamp: new Date(now - 90 * 60000) },
        { userId: worker.id, type: PunchType.ALMUERZO_FIN, timestamp: new Date(now - 60 * 60000) },
      ],
    });

    const res = await request(app)
      .get(`/api/time-entries/summary?userId=${worker.id}&from=${new Date(now - 24 * 3600000).toISOString()}&to=${new Date(now + 3600000).toISOString()}`)
      .set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    const day = res.body.summary[0].byDay.find((d: { hasOpenEntry: boolean }) => d.hasOpenEntry);
    expect(day.totalMinutes).toBe(0);
    expect(day.liveMinutes).toBeGreaterThanOrEqual(149);
    expect(day.liveMinutes).toBeLessThanOrEqual(151);
  });

  it("una entrada olvidada de dias atras no cuenta en vivo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Olvido" });
    await punch(worker.id, "2026-11-20", PunchType.ENTRADA, "07:00");

    const res = await request(app)
      .get(`/api/time-entries/summary?userId=${worker.id}&from=2026-11-20T04:00:00.000Z&to=2026-11-21T04:00:00.000Z`)
      .set(...authHeader(admin.accessToken));

    expect(res.body.summary[0].byDay[0].liveMinutes).toBe(0);
  });
});

describe("time-entries — GET /summary/mine es solo de uno mismo (perfil: Mis horas)", () => {
  it("aunque mande el userId de otra persona, recibe solo sus propias horas", async () => {
    const me = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: other } = await createTestUser({ role: Role.TRABAJADOR_CAMPO, name: "Otro" });
    await punch(me.user.id, "2026-11-10", PunchType.ENTRADA, "07:00");
    await punch(me.user.id, "2026-11-10", PunchType.SALIDA, "15:00");
    await punch(other.id, "2026-11-10", PunchType.ENTRADA, "07:00");
    await punch(other.id, "2026-11-10", PunchType.SALIDA, "18:00");

    const res = await request(app)
      .get(`/api/time-entries/summary/mine?userId=${other.id}&from=2026-11-01T04:00:00.000Z&to=2026-12-01T04:00:00.000Z`)
      .set(...authHeader(me.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.summary).toHaveLength(1);
    expect(res.body.summary[0].user.id).toBe(me.user.id);
    expect(res.body.summary[0].totalMinutes).toBe(480);
  });

  it("cualquier rol puede ver sus propias horas (tambien Mercaderista y Administrador)", async () => {
    for (const role of [Role.MERCADERISTA, Role.ADMINISTRADOR, Role.SUPERVISOR]) {
      const person = await createAndLoginUser(app, { role });
      const res = await request(app).get("/api/time-entries/summary/mine?period=month").set(...authHeader(person.accessToken));
      expect(res.status).toBe(200);
    }
  });
});
