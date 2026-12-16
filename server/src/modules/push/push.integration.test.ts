import { Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { authHeader, createAndLoginUser } from "../../../tests/factories";

const sendPushMock = vi.fn().mockResolvedValue(undefined);
vi.mock("../../utils/push", () => ({
  sendPushToUser: (...args: unknown[]) => sendPushMock(...args),
  notifyInventoryRoles: vi.fn().mockResolvedValue(undefined),
  notifyRoles: vi.fn().mockResolvedValue(undefined),
}));

beforeEach(() => sendPushMock.mockClear());

describe("POST /api/push/test", () => {
  it("sin dispositivos registrados responde 0 y no manda nada; registrado, manda la prueba", async () => {
    const gerente = await createAndLoginUser(app, { role: Role.GERENTE });

    const none = await request(app).post("/api/push/test").set(...authHeader(gerente.accessToken));
    expect(none.status).toBe(200);
    expect(none.body.devices).toBe(0);
    expect(sendPushMock).not.toHaveBeenCalled();

    const subscribed = await request(app)
      .post("/api/push/subscribe")
      .set(...authHeader(gerente.accessToken))
      .send({ endpoint: `https://push.example.com/${gerente.user.id}`, keys: { p256dh: "k", auth: "a" } });
    expect(subscribed.status).toBe(201);

    const sent = await request(app).post("/api/push/test").set(...authHeader(gerente.accessToken));
    expect(sent.body.devices).toBe(1);
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock.mock.calls[0][0]).toBe(gerente.user.id);
  });
});
