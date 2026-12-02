import { openDB, type IDBPDatabase } from "idb";
import { apiClient } from "../api/client";
import { getApiErrorCode } from "../api/apiError";
import { getServerReachable, isServerUnavailable } from "./connectivity";

/**
 * Cola de envios pendientes ("bandeja de salida"): cuando el servidor no esta
 * disponible, lo que el trabajador hace (marcar, registrar material usado,
 * pedir materiales, cambiar el estado de una actividad) se guarda en el
 * celular y se envia solo cuando vuelve la conexion, en el MISMO orden.
 *
 * Cada envio lleva un id unico (clientEventId / batchId) que el servidor usa
 * para no duplicarlo si el envio se repite. Las evidencias (fotos) tienen su
 * propia cola (evidenceQueue.ts).
 */

const DB_NAME = "decs-offline-outbox";
const DB_VERSION = 1;
const STORE = "outbox";

export type OutboxKind = "punch" | "usage" | "materialRequest" | "activityStatus" | "location";
export type OutboxStatus = "pending" | "sending" | "failed";

export interface OutboxItem {
  id: string;
  /** Dueño del envio: nunca se manda con la sesion de otra persona. */
  userId: string;
  kind: OutboxKind;
  /** Texto para mostrar en la lista de pendientes (ya traducido al encolar). */
  label: string;
  createdAt: number;
  status: OutboxStatus;
  method: "post" | "patch";
  url: string;
  json?: unknown;
  fields?: Record<string, string>;
  files?: { name: string; file: File }[];
  /** Codigos de error que significan "esto ya estaba hecho": se descarta sin
   * mostrar error (ej. cambiar a EN_PROGRESO una actividad ya en progreso). */
  okErrorCodes?: string[];
  /** Datos propios del tipo (ej. el tipo y la hora de una marcacion). */
  meta?: Record<string, unknown>;
  lastErrorCode?: string;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  dbPromise ??= openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      const store = db.createObjectStore(STORE, { keyPath: "id" });
      store.createIndex("by-user", "userId");
    },
  });
  return dbPromise;
}

type Listener = () => void;
const listeners = new Set<Listener>();

function notifyChanged(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeOutbox(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function listOutbox(userId: string): Promise<OutboxItem[]> {
  const db = await getDb();
  const items: OutboxItem[] = await db.getAllFromIndex(STORE, "by-user", userId);
  return items.sort((a, b) => a.createdAt - b.createdAt);
}

async function put(item: OutboxItem): Promise<void> {
  const db = await getDb();
  await db.put(STORE, item);
  notifyChanged();
}

export async function discardOutboxItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(STORE, id);
  notifyChanged();
}

export async function retryOutboxItem(id: string, userId: string): Promise<void> {
  const db = await getDb();
  const existing: OutboxItem | undefined = await db.get(STORE, id);
  if (existing) {
    await put({ ...existing, status: "pending", lastErrorCode: undefined });
  }
  await flushOutbox(userId);
}

async function perform(item: OutboxItem) {
  if (item.fields || item.files) {
    const formData = new FormData();
    for (const [key, value] of Object.entries(item.fields ?? {})) {
      formData.append(key, value);
    }
    for (const { name, file } of item.files ?? []) {
      formData.append(name, file);
    }
    return apiClient.request({ method: item.method, url: item.url, data: formData });
  }
  return apiClient.request({ method: item.method, url: item.url, data: item.json });
}

export type NewOutboxItem = Omit<OutboxItem, "createdAt" | "status" | "id"> & { id?: string };

/**
 * Envia ahora; si el servidor no esta disponible (o ya hay envios pendientes
 * de esta persona, para no romper el orden), lo guarda para mandarlo despues.
 * Los errores REALES del servidor (rechazo con errorCode) se relanzan igual
 * que siempre: solo la falta de conexion se convierte en "guardado".
 */
export async function sendOrQueue<T = unknown>(
  input: NewOutboxItem,
): Promise<{ queued: false; data: T } | { queued: true }> {
  const item: OutboxItem = { ...input, id: input.id ?? crypto.randomUUID(), createdAt: Date.now(), status: "pending" };

  const hasBacklog = (await listOutbox(item.userId)).length > 0;
  if (!getServerReachable() || hasBacklog) {
    await put(item);
    void flushOutbox(item.userId);
    return { queued: true };
  }

  try {
    const response = await perform(item);
    return { queued: false, data: response.data as T };
  } catch (error) {
    if (isServerUnavailable(error)) {
      await put(item);
      return { queued: true };
    }
    throw error;
  }
}

const flushing = new Set<string>();

/** Envia lo pendiente de esta persona, uno por uno y en orden. Si se cae la
 * conexion corta ahi; un rechazo real del servidor deja ese item "failed"
 * (se puede reintentar o descartar) y sigue con el siguiente. */
export async function flushOutbox(userId: string): Promise<void> {
  if (flushing.has(userId) || !userId) {
    return;
  }
  flushing.add(userId);
  try {
    const items = (await listOutbox(userId)).filter((item) => item.status !== "failed");
    for (const item of items) {
      await put({ ...item, status: "sending" });
      try {
        await perform(item);
        await discardOutboxItem(item.id);
      } catch (error) {
        if (isServerUnavailable(error)) {
          await put({ ...item, status: "pending" });
          break;
        }
        const code = getApiErrorCode(error);
        if (code && item.okErrorCodes?.includes(code)) {
          await discardOutboxItem(item.id);
          continue;
        }
        // 401 que no se pudo resolver con el refresh: la sesion vencio. No se
        // marca como fallo del envio; queda pendiente para cuando vuelva a entrar.
        if (isUnauthorized(error)) {
          await put({ ...item, status: "pending" });
          break;
        }
        await put({ ...item, status: "failed", lastErrorCode: code });
      }
    }
  } finally {
    flushing.delete(userId);
  }
}

function isUnauthorized(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 401;
}
