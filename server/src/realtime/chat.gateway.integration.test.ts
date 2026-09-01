import { Role } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Socket as ClientSocket } from "socket.io-client";
import { app } from "../app";
import { prisma } from "../config/prisma";
import { createAndLoginUser, createTestActivity, createTestProject } from "../../tests/factories";
import { connectChatClient, startTestChatServer } from "../../tests/socketHelpers";

type Ack = { ok: true } | { ok: false; error: string };

function emitWithAck(socket: ClientSocket, event: string, payload: unknown): Promise<Ack> {
  return new Promise((resolve) => {
    socket.emit(event as never, payload as never, resolve as never);
  });
}

describe("chat.gateway — acceso al chat en tiempo real", () => {
  let server: Awaited<ReturnType<typeof startTestChatServer>>;

  beforeEach(async () => {
    server = await startTestChatServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it("un TRABAJADOR_CAMPO con actividad asignada puede unirse y mandar un mensaje, y lo recibe por 'message:new'", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: admin.user.id });
    await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });

    const socket = await connectChatClient(server.url, worker.accessToken);
    try {
      const joinAck = await emitWithAck(socket, "project:join", { projectId: project.id });
      expect(joinAck).toEqual({ ok: true });

      const received = new Promise((resolve) => socket.once("message:new", resolve));
      const sendAck = await emitWithAck(socket, "message:send", { projectId: project.id, content: "Hola" });
      expect(sendAck).toEqual({ ok: true });

      const message = (await received) as { content: string };
      expect(message.content).toBe("Hola");
    } finally {
      socket.close();
    }
  });

  it("un TRABAJADOR_CAMPO SIN actividad asignada no puede unirse (PROJECT_NOT_FOUND, igual que el REST)", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: admin.user.id });

    const socket = await connectChatClient(server.url, worker.accessToken);
    try {
      const joinAck = await emitWithAck(socket, "project:join", { projectId: project.id });
      expect(joinAck).toEqual({ ok: false, error: "PROJECT_NOT_FOUND" });
    } finally {
      socket.close();
    }
  });

  it("mandar un mensaje sin haber hecho join primero se rechaza con PROJECT_NOT_FOUND", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });

    const socket = await connectChatClient(server.url, admin.accessToken);
    try {
      const sendAck = await emitWithAck(socket, "message:send", { projectId: project.id, content: "sin join" });
      expect(sendAck).toEqual({ ok: false, error: "PROJECT_NOT_FOUND" });
    } finally {
      socket.close();
    }
  });

  it("REGRESION: un TRABAJADOR_CAMPO al que le quitan la actividad asignada pierde el acceso al chat de inmediato, sin necesidad de reconectar", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: admin.user.id });
    const activity = await createTestActivity({ projectId: project.id, assignedUserIds: [worker.user.id] });

    const socket = await connectChatClient(server.url, worker.accessToken);
    try {
      const joinAck = await emitWithAck(socket, "project:join", { projectId: project.id });
      expect(joinAck).toEqual({ ok: true });

      const firstSendAck = await emitWithAck(socket, "message:send", { projectId: project.id, content: "todavia tengo acceso" });
      expect(firstSendAck).toEqual({ ok: true });

      // Se le quita la actividad asignada -- el socket SIGUE conectado y
      // adentro de la sala, no hay reconexion de por medio (eso es
      // justamente lo que reproduce el bug: antes de este fix, el permiso
      // solo se validaba al hacer join).
      await prisma.activityAssignment.deleteMany({ where: { activityId: activity.id, userId: worker.user.id } });

      const secondSendAck = await emitWithAck(socket, "message:send", { projectId: project.id, content: "ya no deberia poder" });
      expect(secondSendAck).toEqual({ ok: false, error: "PROJECT_NOT_FOUND" });

      const messages = await prisma.chatMessage.findMany({ where: { projectId: project.id } });
      expect(messages).toHaveLength(1);
      expect(messages[0]?.content).toBe("todavia tengo acceso");
    } finally {
      socket.close();
    }
  });

  it("un ADMINISTRADOR conserva el acceso al chat de cualquier proyecto sin depender de asignaciones", async () => {
    const admin = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: admin.user.id });

    const socket = await connectChatClient(server.url, admin.accessToken);
    try {
      const joinAck = await emitWithAck(socket, "project:join", { projectId: project.id });
      expect(joinAck).toEqual({ ok: true });

      const sendAck = await emitWithAck(socket, "message:send", { projectId: project.id, content: "hola equipo" });
      expect(sendAck).toEqual({ ok: true });
    } finally {
      socket.close();
    }
  });

  it("conectar sin token de acceso rechaza la conexion (MISSING_TOKEN)", async () => {
    await expect(connectChatClient(server.url, undefined)).rejects.toThrow(/MISSING_TOKEN/);
  });
});
