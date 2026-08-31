import express from "express";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { createLoginRateLimiter } from "./rateLimit.middleware";

// App minima y aislada (no la app real de auth.routes.ts): la instancia real
// del limiter es un singleton en memoria compartido por toda la suite de
// tests, con un max alto a proposito para no interferir con los tests de
// auth/permisos (ver .env.test). Este test verifica el comportamiento del
// middleware en si mismo, con su propia instancia y parametros chicos.
function buildTestApp(windowMs: number, max: number) {
  const app = express();
  app.use(express.json());
  app.post("/test-login", createLoginRateLimiter({ windowMs, max }), (_req, res) => {
    res.status(200).json({ ok: true });
  });
  return app;
}

describe("rateLimit.middleware — createLoginRateLimiter", () => {
  it("permite hasta 'max' requests dentro de la ventana y bloquea con 429 despues", async () => {
    const app = buildTestApp(2000, 3);

    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).post("/test-login").send({});
      expect(res.status).toBe(200);
    }

    const blocked = await request(app).post("/test-login").send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.errorCode).toBe("TOO_MANY_REQUESTS");
  });

  it("se resetea despues de que pasa la ventana", async () => {
    const app = buildTestApp(1000, 2);

    await request(app).post("/test-login").send({});
    await request(app).post("/test-login").send({});
    const blocked = await request(app).post("/test-login").send({});
    expect(blocked.status).toBe(429);

    await new Promise((resolve) => setTimeout(resolve, 1200));

    const afterWindow = await request(app).post("/test-login").send({});
    expect(afterWindow.status).toBe(200);
  });
});
