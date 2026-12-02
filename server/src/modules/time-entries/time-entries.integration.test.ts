import { Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

// Mismo criterio que evidences.integration.test.ts: nunca se ejercita una
// subida real a Cloudinary en tests (.env.test usa credenciales dummy, la
// llamada real fallaria). Ahi las pruebas de "exito" crean la fila directo
// via Prisma en vez de pasar por el endpoint real; aca no se puede (ENTRADA
// SI necesita pasar por el endpoint real para probar la maquina de estados
// end-to-end), asi que en vez se mockea uploadImage puntualmente -- multer
// (imageUpload, sin mockear) sigue parseando el archivo real del multipart
// normalmente, solo la subida a Cloudinary en si queda stubbeada.
vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return {
    ...actual,
    uploadImage: vi.fn().mockResolvedValue({
      url: "https://res.cloudinary.com/test-cloud/image/upload/fake-punch-photo.jpg",
      publicId: "decs/punch-photos/fake-punch-photo",
    }),
  };
});

/** ENTRADA siempre necesita una foto adjunta (multipart) desde que se agrego
 * el control anti-fraude -- el resto de los tipos de marcacion sigue
 * mandando JSON plano, sin cambios. */
function punch(accessToken: string, type: string) {
  const req = request(app)
    .post("/api/time-entries")
    .set(...authHeader(accessToken));

  if (type === "ENTRADA" || type === "SALIDA") {
    return req
      .field("type", type)
      .attach("photo", Buffer.from("fake-image-bytes"), { filename: "marcacion.jpg", contentType: "image/jpeg" });
  }
  return req.send({ type });
}

describe("time-entries — quien puede marcar horario (todos menos Gerente)", () => {
  it("un MERCADERISTA SI puede marcar ENTRADA (antes solo Trabajador de Campo/Supervisor lo veian en la UI, el backend nunca lo bloqueo)", async () => {
    const merchandiser = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    const res = await punch(merchandiser.accessToken, "ENTRADA");

    expect(res.status).toBe(201);
    expect(res.body.timeEntry.type).toBe("ENTRADA");
  });

  it("un ADMINISTRADOR SI puede marcar ENTRADA", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await punch(admin.accessToken, "ENTRADA");

    expect(res.status).toBe(201);
  });

  it("un GERENTE hoy TODAVIA puede marcar via API (el backend nunca tuvo esta restriccion; la exclusion de Gerente es solo de UI por ahora, pendiente confirmar si tambien se bloquea a nivel de API)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.GERENTE });

    const res = await punch(manager.accessToken, "ENTRADA");

    expect(res.status).toBe(201);
  });
});

describe("time-entries — GET /summary (usado por Mapa del equipo) ahora incluye todos los roles que marcan", () => {
  it("el resumen para un manager incluye punches de Mercaderista y Administrador, no solo Trabajador de Campo", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const merchandiser = await createAndLoginUser(app, { role: Role.MERCADERISTA });

    await punch(merchandiser.accessToken, "ENTRADA");

    const res = await request(app).get("/api/time-entries/summary").set(...authHeader(admin.accessToken));

    expect(res.status).toBe(200);
    const userIds = res.body.summary.map((s: { user: { id: string } }) => s.user.id);
    expect(userIds).toContain(merchandiser.user.id);
  });
});

// Regresion server-side de la maquina de estados (isValidPunchSequence) --
// ya estaba correctamente implementada antes de este cambio, pero no tenia
// ningun test dedicado (solo tests de permiso por rol). Cada caso deja
// registrada una regla que si se rompiera dejaria pasar una marcacion
// invalida sin que nada lo detectara.
describe("time-entries — validaciones de secuencia de marcado (server-side, no solo ocultar el boton)", () => {
  it("no se puede marcar ENTRADA si ya hay una jornada abierta sin SALIDA", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");

    const res = await punch(worker.accessToken, "ENTRADA");

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("OPEN_ENTRY_EXISTS");
  });

  it("no se puede iniciar descanso sin una jornada abierta", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await punch(worker.accessToken, "ALMUERZO_INICIO");

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("NO_OPEN_ENTRY_FOR_LUNCH");
  });

  it("no se puede iniciar descanso si ya esta en descanso", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");
    await punch(worker.accessToken, "ALMUERZO_INICIO");

    const res = await punch(worker.accessToken, "ALMUERZO_INICIO");

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("ALREADY_ON_LUNCH");
  });

  it("no se puede terminar el descanso sin haberlo iniciado", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");

    const res = await punch(worker.accessToken, "ALMUERZO_FIN");

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("NO_OPEN_LUNCH");
  });

  it("no se puede terminar la jornada mientras sigue en descanso (hay que terminar el descanso primero)", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");
    await punch(worker.accessToken, "ALMUERZO_INICIO");

    const res = await punch(worker.accessToken, "SALIDA");

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("CANNOT_EXIT_DURING_LUNCH");
  });

  it("no se puede terminar la jornada sin haberla iniciado", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await punch(worker.accessToken, "SALIDA");

    expect(res.status).toBe(409);
    expect(res.body.errorCode).toBe("NO_OPEN_ENTRY");
  });

  it("la secuencia completa valida (entrada -> descanso -> fin de descanso -> salida) funciona de punta a punta", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    expect((await punch(worker.accessToken, "ENTRADA")).status).toBe(201);
    expect((await punch(worker.accessToken, "ALMUERZO_INICIO")).status).toBe(201);
    expect((await punch(worker.accessToken, "ALMUERZO_FIN")).status).toBe(201);
    expect((await punch(worker.accessToken, "SALIDA")).status).toBe(201);
  });
});

describe("time-entries — foto obligatoria al marcar ENTRADA y SALIDA (control anti-fraude)", () => {
  it("rechaza marcar SALIDA sin foto, y con foto la guarda junto con la ubicacion", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");

    const withoutPhoto = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(worker.accessToken))
      .send({ type: "SALIDA" });
    expect(withoutPhoto.status).toBe(400);
    expect(withoutPhoto.body.errorCode).toBe("IMAGE_REQUIRED");

    const withPhoto = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(worker.accessToken))
      .field("type", "SALIDA")
      .field("latitude", "12.52")
      .field("longitude", "-70.03")
      .attach("photo", Buffer.from("fake-image-bytes"), { filename: "salida.jpg", contentType: "image/jpeg" });
    expect(withPhoto.status).toBe(201);
    expect(withPhoto.body.timeEntry.photoUrl).toBeTruthy();
    expect(withPhoto.body.timeEntry.latitude).toBeCloseTo(12.52);
  });

  it("rechaza marcar ENTRADA sin una foto adjunta", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(worker.accessToken))
      .send({ type: "ENTRADA" }); // JSON plano, sin multipart ni foto

    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("IMAGE_REQUIRED");
  });

  it("con la foto adjunta, ENTRADA se guarda con photoUrl/photoPublicId", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await punch(worker.accessToken, "ENTRADA");

    expect(res.status).toBe(201);
    expect(res.body.timeEntry.photoUrl).toBeTruthy();
    expect(res.body.timeEntry.photoPublicId).toBeTruthy();
  });

  it("el almuerzo (ALMUERZO_INICIO/ALMUERZO_FIN) NO exige foto", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");

    const lunchStart = await punch(worker.accessToken, "ALMUERZO_INICIO");
    expect(lunchStart.status).toBe(201);
    expect(lunchStart.body.timeEntry.photoUrl).toBeNull();

    // El fin del descanso guarda solo la ubicacion (sin foto).
    const lunchEnd = await request(app)
      .post("/api/time-entries")
      .set(...authHeader(worker.accessToken))
      .send({ type: "ALMUERZO_FIN", latitude: 12.51, longitude: -70.02 });
    expect(lunchEnd.status).toBe(201);
    expect(lunchEnd.body.timeEntry.photoUrl).toBeNull();
    expect(lunchEnd.body.timeEntry.latitude).toBeCloseTo(12.51);
  });
});

describe("time-entries — GET /today/mine expone el horario y el inicio de la jornada abierta (para el timer en vivo del cliente)", () => {
  it("sin jornada abierta, openEntradaAt es null", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const res = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.openEntradaAt).toBeNull();
  });

  it("con jornada abierta, openEntradaAt trae la hora exacta de la ENTRADA", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const punchRes = await punch(worker.accessToken, "ENTRADA");

    const res = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.openEntradaAt).toBe(punchRes.body.timeEntry.timestamp);
  });

  it("expone el horario configurado del trabajador (scheduledStartTime/EndTime), o null si no tiene uno", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const beforeRes = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));
    expect(beforeRes.body.scheduledStartTime).toBeNull();
    expect(beforeRes.body.scheduledEndTime).toBeNull();

    await prisma.user.update({
      where: { id: worker.user.id },
      data: { scheduledStartTime: "07:00", scheduledEndTime: "16:00" },
    });

    const afterRes = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));
    expect(afterRes.body.scheduledStartTime).toBe("07:00");
    expect(afterRes.body.scheduledEndTime).toBe("16:00");
  });
});

describe("time-entries — marcaciones con hora futura no traban al trabajador", () => {
  it("una marcacion futura ya guardada no cambia los botones de hoy (la pantalla coincide con la validacion)", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");
    await punch(worker.accessToken, "ALMUERZO_INICIO");
    // Dato viejo: un "Fin de almuerzo" cargado a mano para dentro de 30 minutos.
    await prisma.timeEntry.create({
      data: { userId: worker.user.id, type: "ALMUERZO_FIN", timestamp: new Date(Date.now() + 30 * 60 * 1000) },
    });

    const res = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));
    expect(res.body.lastPunchType).toBe("ALMUERZO_INICIO");
    expect(res.body.validNextTypes).toEqual(["ALMUERZO_FIN"]);
  });

  it("no se puede cargar ni corregir a mano una marcacion con hora futura", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const entrada = await punch(worker.accessToken, "ENTRADA");
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const manual = await request(app)
      .post("/api/time-entries/manual")
      .set(...authHeader(admin.accessToken))
      .send({ userId: worker.user.id, type: "ALMUERZO_INICIO", timestamp: future, reason: "prueba" });
    expect(manual.status).toBe(400);
    expect(manual.body.errorCode).toBe("MANUAL_PUNCH_IN_FUTURE");

    const edit = await request(app)
      .patch(`/api/time-entries/${entrada.body.timeEntry.id}`)
      .set(...authHeader(admin.accessToken))
      .send({ timestamp: future, editReason: "prueba" });
    expect(edit.status).toBe(400);
    expect(edit.body.errorCode).toBe("MANUAL_PUNCH_IN_FUTURE");
  });
});

describe("time-entries — DELETE /:id borra una marcacion cargada por error", () => {
  it("un ADMINISTRADOR la borra; un SUPERVISOR y el propio trabajador no pueden", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");
    const lunch = await punch(worker.accessToken, "ALMUERZO_INICIO");
    const id = lunch.body.timeEntry.id;

    const bySupervisor = await request(app).delete(`/api/time-entries/${id}`).set(...authHeader(supervisor.accessToken));
    expect(bySupervisor.status).toBe(403);
    const byWorker = await request(app).delete(`/api/time-entries/${id}`).set(...authHeader(worker.accessToken));
    expect(byWorker.status).toBe(403);

    const byAdmin = await request(app).delete(`/api/time-entries/${id}`).set(...authHeader(admin.accessToken));
    expect(byAdmin.status).toBe(204);
    expect(await prisma.timeEntry.findUnique({ where: { id } })).toBeNull();

    const again = await request(app).delete(`/api/time-entries/${id}`).set(...authHeader(admin.accessToken));
    expect(again.status).toBe(404);
  });
});

describe("time-entries — GET /today/mine expone el descanso (cronometro de descanso y proximo movimiento)", () => {
  it("en descanso trae openLunchAt y los minutos permitidos; al volver, el descanso pasa a closedBreakMinutes", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");

    const working = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));
    expect(working.body.openLunchAt).toBeNull();
    expect(working.body.breakMinutesAllowed).toBe(60);
    expect(working.body.lunchStartTime).toBe("12:00");

    const lunchRes = await punch(worker.accessToken, "ALMUERZO_INICIO");
    const onBreak = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));
    expect(onBreak.body.openLunchAt).toBe(lunchRes.body.timeEntry.timestamp);
    expect(onBreak.body.closedBreakMinutes).toBe(0);

    await punch(worker.accessToken, "ALMUERZO_FIN");
    const back = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));
    expect(back.body.openLunchAt).toBeNull();
    expect(back.body.closedBreakMinutes).toBeGreaterThanOrEqual(0);
  });

  it("la hora de almuerzo y los minutos de descanso se cambian desde Configuracion", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const update = await request(app)
      .patch("/api/settings")
      .set(...authHeader(admin.accessToken))
      .send({ lunchStartTime: "12:30", breakMinutes: 45 });
    expect(update.status).toBe(200);

    const res = await request(app).get("/api/time-entries/today/mine").set(...authHeader(worker.accessToken));
    expect(res.body.lunchStartTime).toBe("12:30");
    expect(res.body.breakMinutesAllowed).toBe(45);
  });
});

describe("time-entries — GET /summary/mine?period= (atajo semana/mes para la pantalla de Horas)", () => {
  it("period=week trae el acumulado de la semana en curso, no solo el dia de hoy", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");
    await punch(worker.accessToken, "SALIDA");

    const res = await request(app)
      .get("/api/time-entries/summary/mine")
      .query({ period: "week" })
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.summary).toHaveLength(1);
    expect(res.body.summary[0].totalMinutes).toBeGreaterThanOrEqual(0);
  });

  it("period=month tambien responde 200 con un unico bucket para el trabajador autenticado", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await punch(worker.accessToken, "ENTRADA");
    await punch(worker.accessToken, "SALIDA");

    const res = await request(app)
      .get("/api/time-entries/summary/mine")
      .query({ period: "month" })
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.summary).toHaveLength(1);
    expect(res.body.summary[0].user.id).toBe(worker.user.id);
  });
});

describe("time-entries — ruta del dia (location_history)", () => {
  const spot = { latitude: 12.52, longitude: -70.03 };
  const autoCheck = (token: string, body: object) =>
    request(app).post("/api/time-entries/auto-check").set(...authHeader(token)).send(body);
  const points = (userId: string) => prisma.locationHistory.findMany({ where: { userId }, orderBy: { recordedAt: "asc" } });

  it("la app abierta FUERA de la jornada no guarda recorrido; una accion del trabajador si", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await autoCheck(worker.accessToken, spot);
    expect(await points(worker.user.id)).toHaveLength(0);

    await autoCheck(worker.accessToken, { ...spot, source: "ACTIVIDAD", label: "Cambiar breaker" });
    const saved = await points(worker.user.id);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ source: "ACTIVIDAD", label: "Cambiar breaker" });
  });

  it("en jornada: la marcacion es un punto; los chequeos periodicos van cada 2 min y las acciones siempre", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await request(app)
      .post("/api/time-entries")
      .set(...authHeader(worker.accessToken))
      .field("type", "ENTRADA")
      .field("latitude", String(spot.latitude))
      .field("longitude", String(spot.longitude))
      .attach("photo", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), { filename: "e.jpg", contentType: "image/jpeg" });
    let saved = await points(worker.user.id);
    expect(saved.map((p) => p.source)).toEqual(["ENTRADA"]);

    await autoCheck(worker.accessToken, spot); // menos de 2 min despues de la entrada: no se repite
    expect(await points(worker.user.id)).toHaveLength(1);

    // Pasados 2 minutos, el chequeo periodico si deja un punto.
    await prisma.locationHistory.updateMany({
      where: { userId: worker.user.id },
      data: { recordedAt: new Date(Date.now() - 3 * 60 * 1000) },
    });
    await autoCheck(worker.accessToken, spot);
    await autoCheck(worker.accessToken, { ...spot, source: "EVIDENCIA" });
    await autoCheck(worker.accessToken, { ...spot, source: "MATERIAL" });
    saved = await points(worker.user.id);
    expect(saved.map((p) => p.source)).toEqual(["ENTRADA", null, "EVIDENCIA", "MATERIAL"]);
  });
});
