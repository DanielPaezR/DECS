import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser, createTestUser, loginAs } from "../../../tests/factories";

describe("auth — resetUserPassword revoca sesiones activas (cuenta potencialmente comprometida)", () => {
  it("despues de un reset por ADMINISTRADOR, el refresh token que ya tenia el usuario deja de servir", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker, password } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    // El "atacante" (o el propio usuario en otro dispositivo) ya tiene una
    // sesion activa ANTES del reset -- ese es justo el escenario que importa:
    // una cuenta comprometida donde alguien mas ya tiene un refresh token
    // valido cuando el Administrador reacciona reseteando la contraseña.
    const compromisedSession = await loginAs(app, worker.email, password);
    expect(compromisedSession.refreshCookie).not.toBeNull();

    const resetRes = await request(app)
      .patch(`/api/auth/users/${worker.id}/reset-password`)
      .set(...authHeader(admin.accessToken))
      .send({ newPassword: "NuevaPassword456!" });
    expect(resetRes.status).toBe(204);

    const refreshAfterReset = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", compromisedSession.refreshCookie!);
    expect(refreshAfterReset.status).toBe(401);
  });

  it("changeOwnPassword (autoservicio) SIGUE sin revocar la sesion actual — sin regresion del comportamiento existente", async () => {
    const { user: worker, password } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const session = await loginAs(app, worker.email, password);

    const changeRes = await request(app)
      .patch("/api/auth/me/password")
      .set(...authHeader(session.accessToken))
      .send({ currentPassword: password, newPassword: "OtraPassword789!" });
    expect(changeRes.status).toBe(204);

    const refreshAfterChange = await request(app).post("/api/auth/refresh").set("Cookie", session.refreshCookie!);
    expect(refreshAfterChange.status).toBe(200);
  });
});

describe("worker documents — el contenido real del archivo debe coincidir con el Content-Type declarado", () => {
  it("rechaza un HTML con script disfrazado de application/pdf (raw en Cloudinary, sin sanitizar)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const res = await request(app)
      .post(`/api/auth/users/${worker.id}/documents`)
      .set(...authHeader(admin.accessToken))
      .field("label", "Cedula")
      .attach("file", Buffer.from("<html><script>alert(document.cookie)</script></html>"), {
        filename: "cedula.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("UNSUPPORTED_FILE_TYPE");
  });
});
