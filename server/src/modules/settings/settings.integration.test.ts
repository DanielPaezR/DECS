import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

describe("settings — lectura abierta a cualquier autenticado, escritura exclusiva de ADMINISTRADOR/GERENTE", () => {
  it("cualquier rol autenticado puede leer la configuracion", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app).get("/api/settings").set(...authHeader(worker.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.settings.officeRadiusMeters).toEqual(expect.any(Number));
  });

  it("un SUPERVISOR recibe 403 al intentar actualizar la configuracion", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const res = await request(app)
      .patch("/api/settings")
      .set(...authHeader(supervisor.accessToken))
      .send({ officeRadiusMeters: 200 });
    expect(res.status).toBe(403);
  });

  it("un ADMINISTRADOR SI puede actualizar la configuracion", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const res = await request(app)
      .patch("/api/settings")
      .set(...authHeader(admin.accessToken))
      .send({ officeRadiusMeters: 200 });
    expect(res.status).toBe(200);
    expect(res.body.settings.officeRadiusMeters).toBe(200);
  });
});

describe("settings — standardDailyMinutes (umbral de horas extra) debe poder actualizarse via API", () => {
  it("un GERENTE puede cambiar standardDailyMinutes, y el nuevo valor se persiste", async () => {
    const manager = await createAndLoginUser(app, { role: Role.GERENTE });

    const res = await request(app)
      .patch("/api/settings")
      .set(...authHeader(manager.accessToken))
      .send({ standardDailyMinutes: 360 });

    expect(res.status).toBe(200);
    expect(res.body.settings.standardDailyMinutes).toBe(360);

    const getRes = await request(app).get("/api/settings").set(...authHeader(manager.accessToken));
    expect(getRes.body.settings.standardDailyMinutes).toBe(360);
  });
});

describe("settings — tasas de Pension/AOV/AZV", () => {
  it("se guardan como porcentaje, se devuelven como decimal y se rechaza un valor fuera de 0-100", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const ok = await request(app)
      .patch("/api/settings")
      .set(...authHeader(admin.accessToken))
      .send({ pensionRatePct: 2.5, aovRatePct: 6, azvRatePct: 1.5 });
    expect(ok.status).toBe(200);
    expect(Number(ok.body.settings.pensionRatePct)).toBe(2.5);
    expect(Number(ok.body.settings.aovRatePct)).toBe(6);
    expect(Number(ok.body.settings.azvRatePct)).toBe(1.5);

    const bad = await request(app)
      .patch("/api/settings")
      .set(...authHeader(admin.accessToken))
      .send({ aovRatePct: 150 });
    expect(bad.status).toBe(400);
  });
});

describe("settings — ventanas de recordatorio invertidas se rechazan (start debe ser anterior a end)", () => {
  it("rechaza morningWindowStart posterior a morningWindowEnd en el mismo update", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await request(app)
      .patch("/api/settings")
      .set(...authHeader(admin.accessToken))
      .send({ morningWindowStart: "07:30", morningWindowEnd: "06:30" });

    expect(res.status).toBe(400);
  });

  it("rechaza afternoonWindowStart posterior a afternoonWindowEnd en el mismo update", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await request(app)
      .patch("/api/settings")
      .set(...authHeader(admin.accessToken))
      .send({ afternoonWindowStart: "18:00", afternoonWindowEnd: "16:30" });

    expect(res.status).toBe(400);
  });

  it("acepta una ventana valida (start anterior a end)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });

    const res = await request(app)
      .patch("/api/settings")
      .set(...authHeader(admin.accessToken))
      .send({ morningWindowStart: "06:00", morningWindowEnd: "07:00" });

    expect(res.status).toBe(200);
    expect(res.body.settings.morningWindowStart).toBe("06:00");
    expect(res.body.settings.morningWindowEnd).toBe("07:00");
  });
});
