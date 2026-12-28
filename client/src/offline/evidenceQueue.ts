import axios from "axios";
import { openDB, type IDBPDatabase } from "idb";
import { apiClient } from "../api/client";
import { getApiErrorCode } from "../api/apiError";
import type { Activity } from "../types/activity";
import { isVideoFile, uploadEvidenceVideoDirectWithActivity, VideoTooLargeError } from "../utils/directVideoUpload";

const DB_NAME = "decs-offline-evidences";
const DB_VERSION = 1;
const STORE_NAME = "pending-evidences";
const BY_ACTIVITY_INDEX = "by-activity";
const BACKGROUND_SYNC_TAG = "evidence-upload-queue";

export type PendingEvidenceStatus = "pending" | "uploading" | "failed";

export interface PendingEvidence {
  id: string;
  activityId: string;
  file: File;
  description: string;
  createdAt: number;
  status: PendingEvidenceStatus;
  /** Era la ultima evidencia: al subirla la actividad queda terminada a esta hora. */
  finishedAt?: string;
  /** errorCode crudo (no traducido) — se traduce recien al mostrarlo, con
   * translateErrorCode(t, ...), igual que cualquier otro error de la app. */
  lastErrorCode?: string;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  dbPromise ??= openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
      store.createIndex(BY_ACTIVITY_INDEX, "activityId");
    },
  });
  return dbPromise;
}

// --- Notificacion a quien este escuchando (los componentes que muestran la
// cola) de que algo cambio -- mismo espiritu simple que el resto de la app
// (sin Redux/Zustand/Context global para esto, ver unreadMessageCount en
// projects: cada quien pide sus propios datos). No hace falta pasar que
// cambio, con "algo cambio, volve a leer tu porcion" alcanza. ---
type QueueListener = () => void;
const listeners = new Set<QueueListener>();

function notifyChanged(): void {
  for (const listener of listeners) {
    listener();
  }
}

// Aviso de "se subio una evidencia de la cola" (para que la tarjeta de esa
// actividad recargue su lista y su contador).
export const EVIDENCE_UPLOADED_EVENT = "decs:evidence-uploaded";
function notifyUploaded(activityId: string): void {
  window.dispatchEvent(new CustomEvent(EVIDENCE_UPLOADED_EVENT, { detail: { activityId } }));
}

export function subscribeToEvidenceQueueChanges(listener: QueueListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

interface ServiceWorkerRegistrationWithSync extends ServiceWorkerRegistration {
  sync: { register(tag: string): Promise<void> };
}

/** Best-effort: si el navegador soporta Background Sync (Chrome/Android —
 * Safari/iOS no lo soporta en absoluto), le pide al service worker que
 * avise a la pestaña abierta cuando vuelva la conexion. El evento "online"
 * (ver Layout.tsx) sigue siendo el mecanismo real que cubre todos los
 * navegadores; esto es un empujon extra donde esta disponible. */
async function requestBackgroundSync(): Promise<void> {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  try {
    const registration = (await navigator.serviceWorker.ready) as ServiceWorkerRegistrationWithSync;
    if (registration.sync) {
      await registration.sync.register(BACKGROUND_SYNC_TAG);
    }
  } catch {
    // Sin soporte de Background Sync, o el registro fallo -- no es fatal,
    // el evento "online" ya cubre este caso.
  }
}

// Archivos que la tarjeta de la actividad esta subiendo ahora mismo (con su
// barra de progreso): flushEvidenceQueue no los toca para no subirlos dos
// veces. Si la app se cierra, este Set se pierde y la cola los retoma al
// volver a abrirla.
const claimedIds = new Set<string>();

export function releaseClaimedEvidence(id: string): void {
  claimedIds.delete(id);
}

export async function enqueueEvidence(
  input: {
    activityId: string;
    file: File;
    description: string;
    finishedAt?: string;
  },
  options: { claim?: boolean } = {},
): Promise<PendingEvidence> {
  const db = await getDb();
  const pending: PendingEvidence = {
    id: crypto.randomUUID(),
    activityId: input.activityId,
    file: input.file,
    description: input.description,
    ...(input.finishedAt ? { finishedAt: input.finishedAt } : {}),
    createdAt: Date.now(),
    status: options.claim ? "uploading" : "pending",
  };
  if (options.claim) {
    claimedIds.add(pending.id);
  }
  await db.put(STORE_NAME, pending);
  notifyChanged();
  void requestBackgroundSync();
  return pending;
}

export async function listPendingForActivity(activityId: string): Promise<PendingEvidence[]> {
  const db = await getDb();
  return db.getAllFromIndex(STORE_NAME, BY_ACTIVITY_INDEX, activityId);
}

export async function discardPendingEvidence(id: string): Promise<void> {
  claimedIds.delete(id);
  const db = await getDb();
  await db.delete(STORE_NAME, id);
  notifyChanged();
}

export async function updatePendingEvidence(id: string, patch: Partial<PendingEvidence>): Promise<void> {
  const db = await getDb();
  const existing = await db.get(STORE_NAME, id);
  if (!existing) {
    return;
  }
  await db.put(STORE_NAME, { ...existing, ...patch });
  notifyChanged();
}

/** Vuelve a poner en "pending" un item que quedo "failed" y dispara un
 * intento de subida inmediato (no espera al proximo evento "online"). */
export async function retryPendingEvidence(id: string): Promise<void> {
  await updatePendingEvidence(id, { status: "pending", lastErrorCode: undefined });
  await flushEvidenceQueue();
}

function isNetworkError(error: unknown): boolean {
  // Un error de axios sin "response" nunca llego a recibir nada del servidor
  // (offline, DNS, timeout, CORS bloqueado) — a diferencia de un 4xx/5xx real,
  // que SI tiene response y es un rechazo genuino, no un problema de conexion.
  return axios.isAxiosError(error) && !error.response;
}

/** Sube un archivo de la cola. El id del item va como clientUploadId: si el
 * servidor ya lo tenia (la app se cerro justo al terminar), devuelve el mismo
 * en vez de crear uno repetido. Devuelve la actividad si quedo terminada. */
export async function uploadPendingEvidence(
  item: PendingEvidence,
  onProgress?: (percent: number) => void,
): Promise<Activity | null> {
  const finish = item.finishedAt ? { finish: true as const, finishedAt: item.finishedAt } : undefined;
  if (isVideoFile(item.file)) {
    // Videos: directo a Cloudinary en pedazos (ver directVideoUpload.ts).
    const result = await uploadEvidenceVideoDirectWithActivity(
      item.activityId,
      item.file,
      item.description,
      onProgress,
      finish,
      item.id,
    );
    return result.activity;
  }
  const formData = new FormData();
  formData.append("image", item.file);
  formData.append("description", item.description);
  formData.append("clientUploadId", item.id);
  if (finish) {
    formData.append("finish", "true");
    formData.append("finishedAt", finish.finishedAt);
  }
  const response = await apiClient.post<{ activity?: Activity | null }>(`/activities/${item.activityId}/evidences`, formData);
  return response.data.activity ?? null;
}

let isFlushing = false;

/**
 * Intenta subir todas las evidencias pendientes, una por una, en orden de
 * creacion. Si una falla por conectividad, corta ahi (asumimos que seguimos
 * offline — insistir con las demas en el mismo intento no tiene sentido);
 * si falla por otra razon (ej. la actividad ya no existe, o el servidor
 * rechaza el archivo), la marca "failed" con el errorCode y sigue con la
 * siguiente, para que un item con problemas no bloquee al resto de la cola.
 */
export async function flushEvidenceQueue(): Promise<void> {
  if (isFlushing || typeof navigator !== "undefined" && !navigator.onLine) {
    return;
  }
  isFlushing = true;
  try {
    const db = await getDb();
    const all: PendingEvidence[] = await db.getAll(STORE_NAME);
    // Tambien las que quedaron "uploading": si la app se cerro o se apago la
    // pantalla a mitad de una subida, quedaban asi para siempre (sin reintento
    // ni boton). Aqui nadie mas esta subiendo (isFlushing), asi que se retoman.
    const toUpload = all
      .filter((item) => !claimedIds.has(item.id))
      .sort((a, b) => a.createdAt - b.createdAt);

    for (const item of toUpload) {
      await updatePendingEvidence(item.id, { status: "uploading" });
      try {
        await uploadPendingEvidence(item);
        await discardPendingEvidence(item.id);
        notifyUploaded(item.activityId);
      } catch (error) {
        if (error instanceof VideoTooLargeError) {
          await updatePendingEvidence(item.id, { status: "failed", lastErrorCode: "VIDEO_TOO_LARGE" });
          continue;
        }
        if (isNetworkError(error)) {
          await updatePendingEvidence(item.id, { status: "pending" });
          break;
        }
        await updatePendingEvidence(item.id, { status: "failed", lastErrorCode: getApiErrorCode(error) });
      }
    }
  } finally {
    isFlushing = false;
  }
}
