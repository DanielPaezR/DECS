import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

describe("payroll — GET /export (Excel de horas y pago)", () => {
  it("ADMINISTRADOR recibe un .xlsx; SUPERVISOR y TRABAJADOR_CAMPO reciben 403", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const query = "?from=2026-08-01&to=2026-08-15";

    const ok = await request(app).get(`/api/payroll/export${query}`).set(...authHeader(admin.accessToken)).buffer(true);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toContain("spreadsheetml.sheet");
    expect(ok.headers["content-disposition"]).toContain("horas-y-pago-2026-08-01-al-2026-08-15.xlsx");

    const asSupervisor = await request(app).get(`/api/payroll/export${query}`).set(...authHeader(supervisor.accessToken));
    const asWorker = await request(app).get(`/api/payroll/export${query}`).set(...authHeader(worker.accessToken));
    expect(asSupervisor.status).toBe(403);
    expect(asWorker.status).toBe(403);
  });

  it("rechaza un rango invertido con 400", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const res = await request(app)
      .get("/api/payroll/export?from=2026-08-15&to=2026-08-01")
      .set(...authHeader(admin.accessToken));
    expect(res.status).toBe(400);
  });
});
