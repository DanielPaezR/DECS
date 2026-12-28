import axios from "axios";
import { apiClient } from "../api/client";
import type { Activity } from "../types/activity";
import type { Evidence } from "../types/evidence";

interface SignedVideoUpload {
  uploadUrl: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  chunkSize: number;
  maxBytes: number;
}

/** El video pesa mas de lo permitido (se avisa antes de empezar a subir). */
export class VideoTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super("VIDEO_TOO_LARGE");
    this.maxBytes = maxBytes;
  }
}

// Esperas entre reintentos de un mismo pedazo (con mala señal).
const RETRY_DELAYS_MS = [2000, 4000, 8000, 15000, 30000];
// La firma de Cloudinary vale ~1 hora: se renueva antes por si la subida es lenta.
const SIGNATURE_MAX_AGE_MS = 45 * 60 * 1000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Error de red (sin respuesta) o error temporal del servidor: vale la pena reintentar. */
function isRetryable(error: unknown): boolean {
  if (!axios.isAxiosError(error)) {
    return false;
  }
  if (!error.response) {
    return true;
  }
  return error.response.status >= 500 || error.response.status === 408 || error.response.status === 429;
}

function newUploadId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Sube un video de evidencia DIRECTO a Cloudinary, en pedazos de ~6 MB, y
 * despues lo registra en la actividad. Con mala señal:
 * - si un pedazo falla se reintenta solo ese pedazo (no el video entero);
 * - onProgress da el porcentaje real (0-100).
 * Si despues de los reintentos sigue sin red, lanza el ultimo error de axios
 * (sin response), asi quien llama lo guarda en la cola sin conexion igual
 * que antes.
 */
export async function uploadEvidenceVideoDirect(
  activityId: string,
  file: File,
  description: string,
  onProgress?: (percent: number) => void,
  finish?: FinishWithEvidence,
  clientUploadId?: string,
): Promise<Evidence> {
  return (await uploadEvidenceVideoDirectWithActivity(activityId, file, description, onProgress, finish, clientUploadId))
    .evidence;
}

/** "Es la ultima evidencia": la actividad queda terminada a finishedAt. */
export interface FinishWithEvidence {
  finish: true;
  finishedAt: string;
}

/** Igual que uploadEvidenceVideoDirect, devolviendo tambien la actividad si se termino con este video. */
export async function uploadEvidenceVideoDirectWithActivity(
  activityId: string,
  file: File,
  description: string,
  onProgress?: (percent: number) => void,
  finish?: FinishWithEvidence,
  /** Id de la cola del telefono: si se reintenta algo que ya llego, no se duplica. */
  clientUploadId?: string,
): Promise<{ evidence: Evidence; activity: Activity | null }> {
  const sign = async () =>
    (await apiClient.post<{ upload: SignedVideoUpload }>(`/activities/${activityId}/evidences/video-upload`)).data.upload;

  let signed = await sign();
  let signedAt = Date.now();
  if (file.size > signed.maxBytes) {
    throw new VideoTooLargeError(signed.maxBytes);
  }

  const uploadId = newUploadId();
  const total = file.size;
  let start = 0;
  let publicId: string | null = null;
  onProgress?.(0);

  while (start < total) {
    const end = Math.min(start + signed.chunkSize, total);
    let attempt = 0;
    for (;;) {
      if (Date.now() - signedAt > SIGNATURE_MAX_AGE_MS) {
        signed = await sign();
        signedAt = Date.now();
      }
      const form = new FormData();
      form.append("file", file.slice(start, end), file.name || "video.mp4");
      form.append("api_key", signed.apiKey);
      form.append("timestamp", String(signed.timestamp));
      form.append("signature", signed.signature);
      form.append("folder", signed.folder);
      try {
        // axios "pelado" (sin el token de la app): esto va a Cloudinary, no a nuestro servidor.
        const response = await axios.post<{ public_id?: string }>(signed.uploadUrl, form, {
          headers: {
            "X-Unique-Upload-Id": uploadId,
            "Content-Range": `bytes ${start}-${end - 1}/${total}`,
          },
          timeout: 120_000,
          onUploadProgress: (event) => {
            const sent = start + Math.min(event.loaded, end - start);
            onProgress?.(Math.min(99, Math.floor((sent / total) * 100)));
          },
        });
        if (response.data.public_id) {
          publicId = response.data.public_id;
        }
        break;
      } catch (error) {
        if (!isRetryable(error) || attempt >= RETRY_DELAYS_MS.length) {
          throw error;
        }
        await wait(RETRY_DELAYS_MS[attempt]);
        attempt += 1;
      }
    }
    start = end;
    onProgress?.(Math.min(99, Math.floor((end / total) * 100)));
  }

  if (!publicId) {
    throw new Error("Cloudinary no devolvió el video subido");
  }

  // Registrar tambien se reintenta: el video ya esta arriba, no se pierde.
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await apiClient.post<{ evidence: Evidence; activity?: Activity | null }>(
        `/activities/${activityId}/evidences/video`,
        { publicId, description, ...(finish ?? {}), ...(clientUploadId ? { clientUploadId } : {}) },
      );
      onProgress?.(100);
      return { evidence: response.data.evidence, activity: response.data.activity ?? null };
    } catch (error) {
      if (!isRetryable(error) || attempt >= RETRY_DELAYS_MS.length) {
        throw error;
      }
      await wait(RETRY_DELAYS_MS[attempt]);
    }
  }
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/");
}
