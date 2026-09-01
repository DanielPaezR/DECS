import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestUser, loginAs } from "../../../tests/factories";

describe("auth — login / sesion", () => {
  it("login valido devuelve accessToken + user, y una cookie httpOnly de refresh", async () => {
    const { user, password } = await createTestUser({ role: Role.SUPERVISOR });

    const res = await request(app).post("/api/auth/login").send({ email: user.email, password });

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.user.email).toBe(user.email);
    expect(res.body.user.passwordHash).toBeUndefined();
    const setCookie = (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
    expect(setCookie.some((c) => c.startsWith("refreshToken=") && c.includes("HttpOnly"))).toBe(true);
  });

  it("contraseña incorrecta rechaza con 401 y no revela si el email existe", async () => {
    const { user } = await createTestUser();
    const res = await request(app).post("/api/auth/login").send({ email: user.email, password: "incorrecta" });
    expect(res.status).toBe(401);
    expect(res.body.errorCode).toBe("INVALID_CREDENTIALS");
  });

  it("email inexistente rechaza con el mismo errorCode que contraseña incorrecta", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "no-existe@example.com", password: "cualquiera" });
    expect(res.status).toBe(401);
    expect(res.body.errorCode).toBe("INVALID_CREDENTIALS");
  });

  it("cuenta desactivada rechaza con un errorCode distinto (USER_ACCOUNT_DEACTIVATED)", async () => {
    const { user, password } = await createTestUser({ isActive: false });
    const res = await request(app).post("/api/auth/login").send({ email: user.email, password });
    expect(res.status).toBe(401);
    expect(res.body.errorCode).toBe("USER_ACCOUNT_DEACTIVATED");
  });

  it("refresh rota el token: el refresh token usado queda invalido para un segundo uso", async () => {
    const { user, password } = await createTestUser();
    const login = await loginAs(app, user.email, password);
    expect(login.refreshCookie).not.toBeNull();

    const first = await request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!);
    expect(first.status).toBe(200);
    expect(first.body.accessToken).toEqual(expect.any(String));

    // Reusar la MISMA cookie de refresh original (ya rotada) debe fallar.
    const reuse = await request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!);
    expect(reuse.status).toBe(401);
  });

  it("logout revoca la sesion: el refresh token deja de servir despues", async () => {
    const { user, password } = await createTestUser();
    const login = await loginAs(app, user.email, password);

    const logoutRes = await request(app).post("/api/auth/logout").set("Cookie", login.refreshCookie!);
    expect(logoutRes.status).toBe(204);

    const afterLogout = await request(app).post("/api/auth/refresh").set("Cookie", login.refreshCookie!);
    expect(afterLogout.status).toBe(401);
  });
});

describe("auth — jerarquia de roles (ensureCanManageTarget via /users/:id/deactivate)", () => {
  it("un ADMINISTRADOR no puede gestionar a otro ADMINISTRADOR", async () => {
    const actor = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: target } = await createTestUser({ role: Role.ADMINISTRADOR });

    const res = await request(app)
      .patch(`/api/auth/users/${target.id}/deactivate`)
      .set(...authHeader(actor.accessToken));

    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("CANNOT_MANAGE_HIGHER_ROLE");
  });

  it("un ADMINISTRADOR no puede gestionar a un GERENTE", async () => {
    const actor = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: target } = await createTestUser({ role: Role.GERENTE });

    const res = await request(app)
      .patch(`/api/auth/users/${target.id}/deactivate`)
      .set(...authHeader(actor.accessToken));

    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe("CANNOT_MANAGE_HIGHER_ROLE");
  });

  it("un GERENTE SI puede gestionar a otro GERENTE (pares en la cima)", async () => {
    const actor = await createAndLoginUser(app, { role: Role.GERENTE });
    const { user: target } = await createTestUser({ role: Role.GERENTE });

    const res = await request(app)
      .patch(`/api/auth/users/${target.id}/deactivate`)
      .set(...authHeader(actor.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.user.isActive).toBe(false);
  });

  it("un GERENTE puede gestionar a un ADMINISTRADOR", async () => {
    const actor = await createAndLoginUser(app, { role: Role.GERENTE });
    const { user: target } = await createTestUser({ role: Role.ADMINISTRADOR });

    const res = await request(app)
      .patch(`/api/auth/users/${target.id}/deactivate`)
      .set(...authHeader(actor.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.user.isActive).toBe(false);
  });

  it("un ADMINISTRADOR SI puede gestionar a un TRABAJADOR_CAMPO (rango claramente menor)", async () => {
    const actor = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: target } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .patch(`/api/auth/users/${target.id}/deactivate`)
      .set(...authHeader(actor.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.user.isActive).toBe(false);
  });
});

describe("auth — documentos de trabajador (autorizacion delegada al service, sin authorize() en la ruta)", () => {
  it("un trabajador puede listar sus propios documentos", async () => {
    const actor = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const res = await request(app)
      .get(`/api/auth/users/${actor.user.id}/documents`)
      .set(...authHeader(actor.accessToken));
    expect(res.status).toBe(200);
  });

  it("un trabajador NO puede listar los documentos de otro trabajador", async () => {
    const actor = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const { user: other } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .get(`/api/auth/users/${other.id}/documents`)
      .set(...authHeader(actor.accessToken));

    expect(res.status).toBe(403);
  });

  it("un SUPERVISOR SI puede listar los documentos de un trabajador", async () => {
    const actor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .get(`/api/auth/users/${worker.id}/documents`)
      .set(...authHeader(actor.accessToken));

    expect(res.status).toBe(200);
  });
});

describe("auth — fileUrl de documentos servida como URL firmada con expiración (access_mode: authenticated)", () => {
  it("un documento con filePublicId + mimeType conocido devuelve fileUrl firmada (con token), no la URL cruda guardada en base", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await prisma.workerDocument.create({
      data: {
        userId: worker.user.id,
        label: "Cédula",
        fileUrl: "https://example.com/fake-cedula.jpg",
        filePublicId: "decs/worker-documents/fake-public-id",
        mimeType: "image/jpeg",
        uploadedById: worker.user.id,
      },
    });

    const res = await request(app)
      .get(`/api/auth/users/${worker.user.id}/documents`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.documents).toHaveLength(1);
    expect(res.body.documents[0].fileUrl).toContain("__cld_token__=");
    expect(res.body.documents[0].fileUrl).not.toBe("https://example.com/fake-cedula.jpg");
  });

  it("un documento sembrado antes de la migración (sin mimeType) conserva su fileUrl original, no hay formato para firmar", async () => {
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    await prisma.workerDocument.create({
      data: {
        userId: worker.user.id,
        label: "Cédula",
        fileUrl: "https://example.com/fake-cedula-legacy.jpg",
        filePublicId: "decs/worker-documents/legacy-public-id",
        mimeType: null,
        uploadedById: worker.user.id,
      },
    });

    const res = await request(app)
      .get(`/api/auth/users/${worker.user.id}/documents`)
      .set(...authHeader(worker.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.documents[0].fileUrl).toBe("https://example.com/fake-cedula-legacy.jpg");
  });
});
