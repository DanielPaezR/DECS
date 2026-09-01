import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { app } from "../src/app";
import { attachChatGateway } from "../src/realtime/chat.gateway";

/**
 * Levanta un http.Server real (mismo patron que server.ts:
 * http.createServer(app) + attachChatGateway) en un puerto libre asignado
 * por el SO (listen(0)) -- necesario porque Socket.IO hace el upgrade a
 * WebSocket sobre el mismo servidor HTTP, no se puede probar el gateway
 * contra `app` solo via supertest como el resto de la suite.
 */
export async function startTestChatServer() {
  const httpServer = http.createServer(app);
  const io = attachChatGateway(httpServer);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, resolve);
  });

  const { port } = httpServer.address() as AddressInfo;

  return {
    url: `http://localhost:${port}`,
    // io.close() tambien cierra el httpServer subyacente (paso por el
    // constructor de socket.io) -- no hace falta cerrarlo aparte.
    close: () => new Promise<void>((resolve) => io.close(() => resolve())),
  };
}

/** Conecta un cliente real de socket.io-client con un access token dado,
 * y espera a que la conexion (el handshake `io.use` de auth) resuelva antes
 * de devolver el socket -- evita que cada test tenga que repetir el
 * boilerplate de connect/connect_error. */
export function connectChatClient(url: string, token: string | undefined): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, {
      auth: (cb) => cb({ token }),
      transports: ["websocket"],
      reconnection: false,
    });
    socket.on("connect", () => resolve(socket));
    socket.on("connect_error", (error) => reject(error));
  });
}
