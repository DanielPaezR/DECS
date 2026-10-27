import { Role } from "@prisma/client";
import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { MIN_ACCESS_TOKEN_SECONDS, parseDurationSeconds, resolveAccessTokenSeconds } from "../../config/env";
import { authHeader, createAndLoginUser, createTestUser, loginAs } from "../../../tests/factories";

const ALL_ROLES: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR, Role.MERCADERISTA, Role.TRABAJADOR_CAMPO];

describe("duracion de la sesion", () => {
  it("el piso es de 12 horas aunque la variable de entorno pida menos", () => {
    expect(MIN_ACCESS_TOKEN_SECONDS).toBe(43_200);
    expect(resolveAccessTokenSeconds("15m")).toBe(43_200);
    expect(resolveAccessTokenSeconds(undefined)).toBe(43_200);
    expect(resolveAccessTokenSeconds("texto-raro")).toBe(43_200);
    expect(resolveAccessTokenSeconds("12h")).toBe(43_200);
    // Mas de 12 h se respeta.
    expect(resolveAccessTokenSeconds("24h")).toBe(86_400);
    expect(resolveAccessTokenSeconds("3d")).toBe(259_200);
    expect(parseDurationSeconds("90")).toBe(90);
  });

  it("todos los perfiles reciben un token de acceso de al menos 12 horas", async () => {
    for (const role of ALL_ROLES) {
      const session = await createAndLoginUser(app, { role });
      const decoded = jwt.decode(session.accessToken) as { iat: number; exp: number };
      expect(decoded.exp - decoded.iat, `${role}`).toBeGreaterThanOrEqual(43_200);
    }
  });

  it("la cookie de renovacion es persistente (Max-Age de 30 dias), no de sesion", async () => {
    const { user, password } = await createTestUser();
    const login = await loginAs(app, user.email, password);
    expect(login.refreshCookie).toMatch(/Max-Age=2592000/i);
    expect(login.refreshCookie).toMatch(/Expires=/i);
    expect(login.refreshCookie).toMatch(/HttpOnly/i);
  });

  it("al cerrar sesion la cookie se borra de verdad (vence en el pasado, sin Max-Age a futuro)", async () => {
    const { user, password } = await createTestUser();
    const login = await loginAs(app, user.email, password);
    const res = await request(app).post("/api/auth/logout").set("Cookie", login.refreshCookie!);
    const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
    const cleared = cookies.find((cookie) => cookie.startsWith("refreshToken="));
    expect(cleared).toBeDefined();
    expect(cleared).toMatch(/refreshToken=;/);
    expect(cleared).not.toMatch(/Max-Age=2592000/i);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });
});

describe("renovacion de sesion", () => {
  it("dos renovaciones simultaneas con el mismo token (dos pestañas) funcionan las dos", async () => {
    const { user, password } = await createTestUser();
    const login = await loginAs(app, user.email, password);

    const [a, b] = await Promise.all([
      request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!),
      request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });

  it("un token rotado hace mas de 30 segundos ya no sirve", async () => {
    const { user, password } = await createTestUser();
    const login = await loginAs(app, user.email, password);
    await request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!);

    await prisma.refreshToken.updateMany({
      where: { userId: user.id },
      data: { rotatedAt: new Date(Date.now() - 60_000) },
    });
    const late = await request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!);
    expect(late.status).toBe(401);
  });

  it("la tolerancia NO aplica a un cierre de sesion: el token revocado por logout nunca se acepta", async () => {
    const { user, password } = await createTestUser();
    const login = await loginAs(app, user.email, password);

    await request(app).post("/api/auth/logout").set("Cookie", login.refreshCookie!);
    const afterLogout = await request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!);
    expect(afterLogout.status).toBe(401);
  });
});

describe("cuenta desactivada con un token todavia vigente", () => {
  it("al desactivar a alguien su token deja de servir al instante, y sus renovaciones tambien", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });

    // Antes de desactivar, el token funciona (y queda en la cache de actividad).
    const before = await request(app).get("/api/auth/me").set(...authHeader(worker.accessToken));
    expect(before.status).toBe(200);

    const deactivate = await request(app)
      .patch(`/api/auth/users/${worker.user.id}/deactivate`)
      .set(...authHeader(admin.accessToken));
    expect(deactivate.status).toBe(200);

    const after = await request(app).get("/api/auth/me").set(...authHeader(worker.accessToken));
    expect(after.status).toBe(401);
    const refresh = await request(app).post("/api/auth/refresh").set("Cookie", worker.refreshCookie!);
    expect(refresh.status).toBe(401);
  });

  it("al reactivarlo vuelve a poder usar su token vigente", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await request(app).patch(`/api/auth/users/${worker.user.id}/deactivate`).set(...authHeader(admin.accessToken));
    expect((await request(app).get("/api/auth/me").set(...authHeader(worker.accessToken))).status).toBe(401);

    const reactivate = await request(app)
      .patch(`/api/auth/users/${worker.user.id}/reactivate`)
      .set(...authHeader(admin.accessToken));
    expect(reactivate.status).toBe(200);
    expect((await request(app).get("/api/auth/me").set(...authHeader(worker.accessToken))).status).toBe(200);
  });
});
