import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser } from "../../../tests/factories";
import { previewPayroll } from "../payroll/payroll.service";

function todayKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(new Date());
}

describe("advances — el trabajador pide un adelanto desde la app", () => {
  it("crea una solicitud PENDIENTE; no se puede tener dos abiertas ni pedir montos invalidos", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    const created = await request(app)
      .post("/api/advances")
      .set(...authHeader(worker.accessToken))
      .send({ amount: 150, note: "Para el alquiler" });
    expect(created.status).toBe(201);
    expect(created.body.request).toMatchObject({ status: "PENDIENTE", note: "Para el alquiler" });
    expect(Number(created.body.request.amount)).toBe(150);

    const second = await request(app)
      .post("/api/advances")
      .set(...authHeader(worker.accessToken))
      .send({ amount: 50 });
    expect(second.status).toBe(409);
    expect(second.body.errorCode).toBe("ADVANCE_REQUEST_ALREADY_PENDING");

    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    for (const amount of [0, -5]) {
      const bad = await request(app)
        .post("/api/advances")
        .set(...authHeader(other.accessToken))
        .send({ amount });
      expect(bad.status).toBe(400);
    }
  });

  it("GERENTE y ADMINISTRADOR no piden adelantos (no cobran por horas); Mercaderista y Supervisor si", async () => {
    const gerente = await createAndLoginUser(app, { role: Role.GERENTE });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });

    for (const [actor, expected] of [
      [gerente, 403],
      [admin, 403],
      [mercaderista, 201],
      [supervisor, 201],
    ] as const) {
      const res = await request(app)
        .post("/api/advances")
        .set(...authHeader(actor.accessToken))
        .send({ amount: 10 });
      expect(res.status).toBe(expected);
    }
  });

  it("/mine devuelve mis solicitudes y mis adelantos/descuentos (incluidas las deudas que cargo el jefe), no los de otros", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const other = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await prisma.salaryAdjustment.create({
      data: { userId: worker.user.id, type: "DESCUENTO", amount: 12.5, reason: "Queso", effectiveDate: new Date(), createdById: admin.user.id },
    });
    await prisma.salaryAdjustment.create({
      data: { userId: other.user.id, type: "DESCUENTO", amount: 99, reason: "Ajeno", effectiveDate: new Date(), createdById: admin.user.id },
    });
    await request(app).post("/api/advances").set(...authHeader(worker.accessToken)).send({ amount: 30 });

    const res = await request(app).get("/api/advances/mine").set(...authHeader(worker.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.requests).toHaveLength(1);
    expect(res.body.adjustments).toHaveLength(1);
    expect(res.body.adjustments[0]).toMatchObject({ type: "DESCUENTO", reason: "Queso" });
  });
});

describe("advances — Administrador/Gerente aprueban o rechazan", () => {
  it("aprobar crea el ADELANTO de sueldo y la liquidacion lo descuenta; la solicitud queda enlazada", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO, hourlyRate: 20 });
    const created = await request(app).post("/api/advances").set(...authHeader(worker.accessToken)).send({ amount: 100 });

    const resolved = await request(app)
      .patch(`/api/advances/${created.body.request.id}/resolve`)
      .set(...authHeader(admin.accessToken))
      .send({ approved: true, note: "Aprobado" });
    expect(resolved.status).toBe(200);
    expect(resolved.body.request).toMatchObject({ status: "APROBADA", resolutionNote: "Aprobado" });

    const adjustment = await prisma.salaryAdjustment.findFirstOrThrow({ where: { userId: worker.user.id } });
    expect(adjustment).toMatchObject({ type: "ADELANTO", createdById: admin.user.id });
    expect(Number(adjustment.amount)).toBe(100);
    expect(resolved.body.request.salaryAdjustmentId).toBe(adjustment.id);

    const today = todayKey();
    const preview = await previewPayroll({ userId: worker.user.id, periodStart: today, periodEnd: today });
    expect(preview.totalAdvances).toBe(100);
    expect(preview.netPay).toBe(-100); // sin horas, el adelanto queda como saldo en contra
  });

  it("rechazar no crea ningun adelanto; una solicitud resuelta no se vuelve a resolver", async () => {
    const gerente = await createAndLoginUser(app, { role: Role.GERENTE });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const created = await request(app).post("/api/advances").set(...authHeader(worker.accessToken)).send({ amount: 40 });
    const id = created.body.request.id;

    const rejected = await request(app)
      .patch(`/api/advances/${id}/resolve`)
      .set(...authHeader(gerente.accessToken))
      .send({ approved: false, note: "Todavia no" });
    expect(rejected.body.request.status).toBe("RECHAZADA");
    expect(await prisma.salaryAdjustment.count()).toBe(0);

    const again = await request(app)
      .patch(`/api/advances/${id}/resolve`)
      .set(...authHeader(gerente.accessToken))
      .send({ approved: true });
    expect(again.status).toBe(409);
    expect(again.body.errorCode).toBe("ADVANCE_REQUEST_ALREADY_RESOLVED");

    // Resuelta: ya puede pedir otro.
    const next = await request(app).post("/api/advances").set(...authHeader(worker.accessToken)).send({ amount: 20 });
    expect(next.status).toBe(201);
  });

  it("solo ADMINISTRADOR/GERENTE ven la cola y resuelven (ni Supervisor ni el propio trabajador)", async () => {
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const created = await request(app).post("/api/advances").set(...authHeader(worker.accessToken)).send({ amount: 40 });

    for (const actor of [supervisor, worker]) {
      const list = await request(app).get("/api/advances").set(...authHeader(actor.accessToken));
      expect(list.status).toBe(403);
      const resolve = await request(app)
        .patch(`/api/advances/${created.body.request.id}/resolve`)
        .set(...authHeader(actor.accessToken))
        .send({ approved: true });
      expect(resolve.status).toBe(403);
    }

    const queue = await request(app).get("/api/advances?status=PENDIENTE").set(...authHeader(admin.accessToken));
    expect(queue.status).toBe(200);
    expect(queue.body.requests).toHaveLength(1);
    expect(queue.body.requests[0].user.name).toBe(worker.user.name);
  });
});
