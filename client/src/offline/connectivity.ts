import axios from "axios";
import { useSyncExternalStore } from "react";

// Mismo valor que api/client.ts (no se importa de ahi para no crear un ciclo:
// client.ts usa este modulo en sus interceptores).
const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:4000";

const PING_INTERVAL_MS = 15_000;

type Listener = () => void;

let reachable = true;
const listeners = new Set<Listener>();
const reconnectListeners = new Set<Listener>();
let pingTimer: number | null = null;

/** El servidor "no esta disponible" cuando la peticion ni siquiera llega (sin
 * internet, DNS, timeout) o cuando responde la pagina de error de la
 * plataforma (502/503/504, o un 404 sin el errorCode que siempre trae
 * nuestra API) -- caso tipico de una caida del hosting. Un 4xx/5xx REAL de la
 * API (con errorCode) no es esto: es un rechazo genuino. */
export function isServerUnavailable(error: unknown): boolean {
  if (!axios.isAxiosError(error)) {
    return false;
  }
  if (!error.response) {
    return true;
  }
  const status = error.response.status;
  if (status === 502 || status === 503 || status === 504) {
    return true;
  }
  if (status === 404) {
    const data = error.response.data as { errorCode?: string } | undefined;
    return !data?.errorCode;
  }
  return false;
}

export function getServerReachable(): boolean {
  return reachable;
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

async function pingOnce(): Promise<void> {
  try {
    await axios.get(`${API_BASE}/health`, { timeout: 6000 });
    setServerReachable(true);
  } catch {
    // sigue sin conexion: el temporizador vuelve a intentar
  }
}

function startPinging(): void {
  if (pingTimer !== null) {
    return;
  }
  pingTimer = window.setInterval(() => void pingOnce(), PING_INTERVAL_MS);
}

function stopPinging(): void {
  if (pingTimer !== null) {
    window.clearInterval(pingTimer);
    pingTimer = null;
  }
}

/** Lo llaman los interceptores de axios (y el ping): cualquier respuesta real
 * del servidor lo marca disponible; un fallo de conexion, no disponible. */
export function setServerReachable(next: boolean): void {
  if (next === reachable) {
    return;
  }
  reachable = next;
  notify();
  if (next) {
    stopPinging();
    for (const listener of reconnectListeners) {
      listener();
    }
  } else {
    startPinging();
  }
}

/** Se llama cada vez que se recupera la conexion con el servidor. */
export function onServerReconnected(listener: Listener): () => void {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useServerReachable(): boolean {
  return useSyncExternalStore(subscribe, getServerReachable, () => true);
}

if (typeof window !== "undefined") {
  window.addEventListener("offline", () => setServerReachable(false));
  window.addEventListener("online", () => void pingOnce());
}
