import {
  v2 as cloudinary,
  type ConfigOptions,
  type UploadApiErrorResponse,
  type UploadApiResponse,
} from "cloudinary";
import multer from "multer";
import { env } from "./env";
import { ApiError } from "../utils/ApiError";
import { ErrorCode } from "../utils/errorCodes";

/**
 * Imagenes (evidencias fotograficas, imagenes de referencia de actividades,
 * etc.): se suben a Cloudinary, nunca a disco local. Mismo flujo en
 * desarrollo y produccion — sin branch "si es local, disco; si es prod,
 * Cloudinary" — para que ambos entornos se comporten igual. Ver README →
 * "Evidencias fotograficas" para el detalle de por que (filesystem efimero
 * en Railway).
 */
cloudinary.config({
  cloud_name: env.cloudinaryCloudName,
  api_key: env.cloudinaryApiKey,
  api_secret: env.cloudinaryApiSecret,
  // auth_token.key es una clave DISTINTA del api_secret (ver env.ts) — la
  // requiere el SDK para poder firmar cualquier auth_token, incluso cuando
  // buildSignedDeliveryUrl la pasa "de nuevo" per-call: el merge interno del
  // SDK (config().auth_token + options.auth_token) necesita encontrar "key"
  // en algun lado, y el unico lugar sensato es la config global. El tipo
  // AuthTokenApiOptions exige "acl" tambien, pero eso solo aplica al generar
  // un token puntual (auth_token.js), no a la config global — de ahi el cast.
  auth_token: { key: env.cloudinaryAuthTokenKey } as ConfigOptions["auth_token"],
});

export const EVIDENCES_FOLDER = "decs/evidences";
export const ACTIVITY_REFERENCE_IMAGES_FOLDER = "decs/activities";
export const USER_PROFILE_PHOTOS_FOLDER = "decs/profiles";
export const VEHICLE_INCIDENT_PHOTOS_FOLDER = "decs/vehicle-incidents";

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Generico: cualquier campo de SOLO imagen (foto de perfil, foto de
 * incidente de vehiculo, etc.) pasa por el mismo multer — memoryStorage,
 * mismo limite y mismos tipos permitidos. Evidencias e imagen de referencia
 * de actividad usan mediaUpload (abajo), que ademas acepta video. */
export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(
        new ApiError(
          400,
          ErrorCode.UNSUPPORTED_IMAGE_TYPE,
          "Formato de imagen no soportado (usa JPEG, PNG o WEBP)",
        ),
      );
      return;
    }
    cb(null, true);
  },
});

const VIDEO_MIME_TYPES = new Set(["video/mp4", "video/quicktime"]);
const ALLOWED_MEDIA_MIME_TYPES = new Set([...ALLOWED_MIME_TYPES, ...VIDEO_MIME_TYPES]);

const MAX_IMAGE_SIZE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024;

export function isVideoMimeType(mimetype: string): boolean {
  return VIDEO_MIME_TYPES.has(mimetype);
}

/** Evidencias e imagen de referencia de actividad: imagen O video (MP4,
 * QuickTime/MOV) — a diferencia de imageUpload, que se mantiene solo-imagen
 * para el resto de subidas. El limite de multer usa el maximo (video,
 * 50MB); el limite mas chico de imagen (8MB) se valida aparte con
 * ensureMediaWithinSizeLimit, porque multer no soporta un limite
 * condicional por mimetype en un solo middleware. */
export const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VIDEO_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MEDIA_MIME_TYPES.has(file.mimetype)) {
      cb(
        new ApiError(
          400,
          ErrorCode.UNSUPPORTED_MEDIA_TYPE,
          "Formato no soportado (usa JPEG, PNG, WEBP, MP4 o MOV)",
        ),
      );
      return;
    }
    cb(null, true);
  },
});

/** Si el archivo que paso el fileFilter de mediaUpload es una imagen (no
 * video), reaplica el limite de 8MB que multer no pudo aplicar solo (ver
 * comentario de mediaUpload). Se llama despues de multer, antes de subir a
 * Cloudinary. */
export function ensureMediaWithinSizeLimit(file: Express.Multer.File): void {
  if (!isVideoMimeType(file.mimetype) && file.buffer.length > MAX_IMAGE_SIZE_BYTES) {
    throw new ApiError(400, ErrorCode.UPLOAD_ERROR, "La imagen no puede pesar más de 8MB");
  }
}

export interface UploadedImage {
  url: string;
  publicId: string;
}

/**
 * Duracion (en segundos) del token de las URLs firmadas por categoria — ver
 * buildSignedDeliveryUrl. Documentos de trabajador (cedulas) y facturas usan
 * la ventana mas corta por ser lo mas sensible; evidencias usa una mas larga
 * porque se revisan mas seguido en el flujo normal (un manager puede volver
 * a mirar la misma evidencia varias veces durante una revision).
 */
export const SIGNED_URL_DURATION_SECONDS = {
  evidence: 60 * 60,
  invoice: 10 * 60,
  workerDocument: 10 * 60,
} as const;

/**
 * Genera una URL de entrega firmada y con expiracion para un asset marcado
 * como access_mode: "authenticated" (ver uploadImage/uploadInvoiceFile/
 * uploadDocumentFile mas abajo) — sigue funcionando igual en <img src>/
 * <iframe src> (es una URL http normal), pero el token (sign_url + auth_token)
 * expira solo y no se puede adivinar ni reusar despues de vencido. Se llama
 * SIEMPRE al servir una respuesta (listar/obtener), nunca se persiste: la
 * base solo guarda el public_id, la URL que viaja en cada response es
 * generada fresca en ese momento (computo local con el api_secret
 * configurado, no pega contra la red de Cloudinary).
 */
export function buildSignedDeliveryUrl(
  publicId: string,
  resourceType: "image" | "video" | "raw",
  durationSeconds: number,
  format?: string,
): string {
  return cloudinary.url(publicId, {
    resource_type: resourceType,
    secure: true,
    sign_url: true,
    auth_token: { duration: durationSeconds },
    ...(format ? { format } : {}),
  });
}

/**
 * Sube un buffer (nunca toca disco) a Cloudinary. "folder" separa evidencias
 * de imagenes de referencia de actividades (u otro tipo que se agregue mas
 * adelante) dentro de la misma cuenta. "publicId" fijo es solo para el seed
 * (idempotente: volver a correrlo pisa el mismo asset en vez de duplicarlo);
 * las subidas reales de usuarios usan un public_id autogenerado. "resourceType"
 * default "image" (todos los llamadores existentes); evidencias/referencia de
 * actividad lo pasan explicito segun el mimetype recibido (ver isVideoMimeType).
 * "authenticated": true restringe el acceso (access_mode) para que la URL
 * publica de Cloudinary NO sirva el archivo directo — solo evidencias la usa
 * hoy (ver evidences.service.ts); el resto (imagen de referencia de
 * actividad, foto de perfil, foto de incidente de vehiculo) sigue publico
 * como antes, no estaba en el alcance de este cambio.
 */
export function uploadImage(
  buffer: Buffer,
  options: { folder: string; publicId?: string; resourceType?: "image" | "video"; authenticated?: boolean },
): Promise<UploadedImage> {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder,
        resource_type: options.resourceType ?? "image",
        ...(options.authenticated ? { access_mode: "authenticated" } : {}),
        ...(options.publicId ? { public_id: options.publicId, overwrite: true } : {}),
      },
      (error?: UploadApiErrorResponse, result?: UploadApiResponse) => {
        if (error || !result) {
          reject(error ?? new Error("Cloudinary no devolvió resultado al subir la imagen"));
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      },
    );
    uploadStream.end(buffer);
  });
}

/** resourceType default "image" (todos los llamadores existentes, que solo
 * manejan fotos); evidencias/referencia de actividad lo pasan explicito
 * segun el mediaType guardado — Cloudinary no encuentra el asset para
 * destruirlo si el resource_type no coincide con el que se uso al subirlo. */
export async function deleteImage(publicId: string, resourceType: "image" | "video" = "image"): Promise<void> {
  // invalidate: true - sin esto, destroy() borra el asset de Cloudinary pero
  // el cache del CDN puede seguir sirviendo la imagen vieja por un rato.
  await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
}

/**
 * "Magic bytes" (primeros bytes reales del archivo) por mimetype. El
 * fileFilter de multer (arriba) solo valida el Content-Type que declara el
 * cliente en el multipart — un campo que el propio cliente controla, no algo
 * que se derive del contenido — asi que alguien puede mandar cualquier
 * archivo (ej. un .html con <script>) declarando Content-Type: application/pdf
 * y pasa ese filtro igual. Para imagenes (resource_type "image") esto importa
 * menos: Cloudinary transcodifica/reprocesa el archivo al subirlo, lo que en
 * la practica neutraliza contenido malicioso disfrazado de imagen. Pero
 * facturas y documentos de trabajador se suben como resource_type "raw" (ver
 * uploadInvoiceFile/uploadDocumentFile) — Cloudinary los sirve tal cual, byte
 * por byte, sin sanitizar nada — asi que ahi la validacion de contenido real
 * es la unica defensa contra ese disfraz.
 */
function matchesPdfSignature(buffer: Buffer): boolean {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

function matchesJpegSignature(buffer: Buffer): boolean {
  return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

function matchesPngSignature(buffer: Buffer): boolean {
  const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return buffer.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i) => buffer[i] === byte);
}

function matchesWebpSignature(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("latin1") === "RIFF" &&
    buffer.subarray(8, 12).toString("latin1") === "WEBP"
  );
}

const SIGNATURE_CHECK_BY_MIME: Record<string, (buffer: Buffer) => boolean> = {
  "application/pdf": matchesPdfSignature,
  "image/jpeg": matchesJpegSignature,
  "image/png": matchesPngSignature,
  "image/webp": matchesWebpSignature,
};

/**
 * Verifica que los bytes reales del archivo coincidan con el mimetype
 * declarado. Se llama solo desde uploadInvoiceFile/uploadDocumentFile (los
 * dos puntos de subida resource_type "raw"), no desde uploadImage: ahi
 * Cloudinary ya hace ese trabajo de sanitizacion via transcodificacion. Si el
 * mimetype no esta en el mapa (no deberia pasar — multer ya lo habria
 * rechazado antes por fileFilter), no bloquea: no es su responsabilidad
 * duplicar esa validacion, solo la de detectar un disfraz entre los tipos
 * permitidos.
 */
export function ensureFileContentMatchesDeclaredType(buffer: Buffer, mimetype: string): void {
  const matchesSignature = SIGNATURE_CHECK_BY_MIME[mimetype];
  if (matchesSignature && !matchesSignature(buffer)) {
    throw new ApiError(
      400,
      ErrorCode.UNSUPPORTED_FILE_TYPE,
      "El contenido del archivo no coincide con el tipo declarado",
    );
  }
}

export const INVOICES_FOLDER = "decs/invoices";

const ALLOWED_INVOICE_MIME_TYPES = new Set(["application/pdf"]);

/** Solo facturas (PDF) — multer/fileFilter separado del de imagenes para no
 * abrir PDF en evidencias/perfil/actividades, que siguen siendo solo imagen. */
export const invoiceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_INVOICE_MIME_TYPES.has(file.mimetype)) {
      cb(new ApiError(400, ErrorCode.UNSUPPORTED_FILE_TYPE, "Formato de archivo no soportado (usa PDF)"));
      return;
    }
    cb(null, true);
  },
});

/** Sube un PDF a Cloudinary como resource_type "raw" (no es una imagen que
 * Cloudinary deba procesar/transformar, solo un archivo que se sirve tal
 * cual). format: "pdf" es obligatorio aca — sin el, Cloudinary no sabe que
 * tipo de archivo es (el buffer no lleva nombre) y lo sirve como
 * application/octet-stream con Content-Disposition: attachment, forzando
 * descarga en vez de poder mostrarlo embebido (ver mismo comentario en
 * uploadDocumentFile/DOCUMENT_MIME_TO_FORMAT — invoiceUpload ya valida PDF
 * unicamente, no hace falta un mapa de mimetype a formato). */
export function uploadInvoiceFile(buffer: Buffer): Promise<UploadedImage> {
  ensureFileContentMatchesDeclaredType(buffer, "application/pdf");
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      { folder: INVOICES_FOLDER, resource_type: "raw", format: "pdf", access_mode: "authenticated" },
      (error?: UploadApiErrorResponse, result?: UploadApiResponse) => {
        if (error || !result) {
          reject(error ?? new Error("Cloudinary no devolvió resultado al subir la factura"));
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      },
    );
    uploadStream.end(buffer);
  });
}

export async function deleteInvoiceFile(publicId: string): Promise<void> {
  await cloudinary.uploader.destroy(publicId, { resource_type: "raw", invalidate: true });
}

export const WORKER_DOCUMENTS_FOLDER = "decs/worker-documents";

const ALLOWED_DOCUMENT_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

/** Documentos del trabajador (cedula, certificados...): imagen escaneada O
 * PDF, a diferencia de imageUpload (solo imagen) e invoiceUpload (solo PDF). */
export const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_DOCUMENT_MIME_TYPES.has(file.mimetype)) {
      cb(new ApiError(400, ErrorCode.UNSUPPORTED_FILE_TYPE, "Formato de archivo no soportado (usa JPEG, PNG, WEBP o PDF)"));
      return;
    }
    cb(null, true);
  },
});

export interface UploadedDocumentFile extends UploadedImage {
  /** Tamaño en bytes, tal como lo devuelve Cloudinary — se persiste en
   * WorkerDocument.fileSize (ver auth.service.ts uploadWorkerDocument). */
  bytes: number;
}

/** Subir un Buffer "pelado" (sin nombre de archivo) a un resource_type "raw"
 * sin indicar "format" hace que Cloudinary no sepa que tipo de archivo es:
 * lo sirve como application/octet-stream con Content-Disposition: attachment
 * (fuerza descarga), lo que rompe mostrarlo en un <iframe>. Mapear el
 * mimetype a la extension esperada por Cloudinary evita eso — con format
 * seteado, sirve el Content-Type correcto y lo deja embeber inline. */
export const DOCUMENT_MIME_TO_FORMAT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Sube como resource_type "raw" (igual que las facturas): no es una imagen
 * que Cloudinary deba transformar, solo un archivo que se sirve tal cual —
 * mismo tratamiento para la foto escaneada de una cedula que para un PDF.
 * "mimetype" (de Express.Multer.File) fija el "format" de Cloudinary para
 * que la URL resultante sirva el Content-Type correcto (ver comentario de
 * DOCUMENT_MIME_TO_FORMAT). */
export function uploadDocumentFile(buffer: Buffer, mimetype: string): Promise<UploadedDocumentFile> {
  ensureFileContentMatchesDeclaredType(buffer, mimetype);
  return new Promise((resolve, reject) => {
    const format = DOCUMENT_MIME_TO_FORMAT[mimetype];
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: WORKER_DOCUMENTS_FOLDER,
        resource_type: "raw",
        access_mode: "authenticated",
        ...(format ? { format } : {}),
      },
      (error?: UploadApiErrorResponse, result?: UploadApiResponse) => {
        if (error || !result) {
          reject(error ?? new Error("Cloudinary no devolvió resultado al subir el documento"));
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id, bytes: result.bytes });
      },
    );
    uploadStream.end(buffer);
  });
}

export async function deleteDocumentFile(publicId: string): Promise<void> {
  await cloudinary.uploader.destroy(publicId, { resource_type: "raw", invalidate: true });
}
