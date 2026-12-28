/**
 * URLs de entrega de Cloudinary con transformaciones.
 *
 * La base guarda la URL original (secure_url): mostrarla tal cual en una
 * miniatura o un avatar descarga la foto completa del celular (3-5 MB) por
 * cada cuadrito. Estas funciones piden a Cloudinary una version del tamano
 * que de verdad se ve, sin tocar la base: insertan la transformacion justo
 * despues de "/upload/".
 *
 * Solo se tocan URLs de res.cloudinary.com con /image/upload/ o
 * /video/upload/. Todo lo demas (PDF en /raw/upload/, blob:, data:, URLs de
 * prueba) se devuelve igual.
 */

export const THUMBNAIL = "w_400,c_limit,f_auto,q_auto";
export const AVATAR = "w_160,h_160,c_fill,g_face,f_auto,q_auto";
export const LARGE = "w_1600,c_limit,f_auto,q_auto";
export const VIDEO_POSTER = "so_0,w_400,c_limit,q_auto";
export const VIDEO_PLAYBACK = "q_auto";

const CLOUDINARY_HOST = "res.cloudinary.com";

// Claves de parametros de transformacion de Cloudinary ("w_400", "c_limit",
// "fl_attachment"...). Se usa para distinguir un segmento de transformacion
// de una carpeta del public_id que casualmente lleve "_".
const TRANSFORM_KEYS = new Set([
  "a", "ac", "af", "ar", "b", "bo", "br", "c", "co", "cs", "d", "dl", "dn", "dpr", "du", "e", "eo", "f", "fl",
  "fn", "fps", "g", "h", "ki", "l", "o", "p", "pg", "q", "r", "so", "sp", "t", "u", "vc", "vs", "w", "x", "y", "z",
]);

function isTransformSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment.split(",").every((part) => {
      if (part.startsWith("$")) {
        return true; // variables de usuario ($foo_10)
      }
      const separator = part.indexOf("_");
      return separator > 0 && TRANSFORM_KEYS.has(part.slice(0, separator));
    })
  );
}

export interface CloudinaryParts {
  /** "https://res.cloudinary.com/<cloud>/<tipo>/upload/" */
  base: string;
  resourceType: "image" | "video" | "raw";
  /** Transformaciones que ya traia la URL, en orden. */
  transforms: string[];
  /** Version ("v123/") si la hay, mas el public_id con extension. */
  rest: string;
  /** "?..." o "#..." que traia la URL (raro, se conserva tal cual). */
  suffix: string;
}

/** Separa una URL de entrega de Cloudinary; null si no es una. */
export function parseCloudinaryUrl(url: string | null | undefined): CloudinaryParts | null {
  if (!url || (!url.startsWith("https://") && !url.startsWith("http://"))) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname !== CLOUDINARY_HOST) {
    return null;
  }
  // /<cloud>/<image|video|raw>/upload/<...>
  const match = /^\/([^/]+)\/(image|video|raw)\/upload\/(.+)$/.exec(parsed.pathname);
  if (!match) {
    return null;
  }
  const [, cloud, resourceType, tail] = match;
  const segments = tail.split("/");
  const transforms: string[] = [];
  // La ultima parte siempre es el public_id: nunca se toma como transformacion.
  while (segments.length > 1 && isTransformSegment(segments[0])) {
    transforms.push(segments.shift()!);
  }
  return {
    base: `${parsed.protocol}//${parsed.host}/${cloud}/${resourceType}/upload/`,
    resourceType: resourceType as CloudinaryParts["resourceType"],
    transforms,
    rest: segments.join("/"),
    suffix: parsed.search + parsed.hash,
  };
}

function build(parts: CloudinaryParts, transforms: string[], rest = parts.rest): string {
  const chain = transforms.length > 0 ? `${transforms.join("/")}/` : "";
  return `${parts.base}${chain}${rest}${parts.suffix}`;
}

/** Agrega una transformacion (al final de las que ya tenga) a una URL de
 * imagen o video de Cloudinary. Cualquier otra URL vuelve igual. */
export function withTransform(url: string, transform: string): string;
export function withTransform(url: string | null | undefined, transform: string): string | null | undefined;
export function withTransform(url: string | null | undefined, transform: string): string | null | undefined {
  const parts = parseCloudinaryUrl(url);
  if (!parts || parts.resourceType === "raw") {
    return url;
  }
  return build(parts, [...parts.transforms, transform]);
}

/** La URL sin ninguna transformacion: el archivo original. */
export function originalUrl(url: string): string {
  const parts = parseCloudinaryUrl(url);
  return parts ? build(parts, []) : url;
}

/** Miniatura (tarjetas, cuadritos de inventario, evidencias). */
export function thumbnailUrl<T extends string | null | undefined>(url: T): T {
  return withTransform(url, THUMBNAIL) as T;
}

/** Foto de perfil: cuadrada, centrada en la cara. */
export function avatarUrl<T extends string | null | undefined>(url: T): T {
  return withTransform(url, AVATAR) as T;
}

/** Imagen a pantalla completa (lightbox). */
export function largeImageUrl<T extends string | null | undefined>(url: T): T {
  return withTransform(url, LARGE) as T;
}

/** Video para reproducir: misma resolucion y formato, calidad automatica. */
export function videoPlaybackUrl<T extends string | null | undefined>(url: T): T {
  const parts = parseCloudinaryUrl(url);
  if (!parts || parts.resourceType !== "video") {
    return url;
  }
  return build(parts, [...parts.transforms, VIDEO_PLAYBACK]) as T;
}

/** Imagen fija (primer cuadro) de un video, como .jpg. Null si la URL no es
 * un video de Cloudinary: ahi no hay forma de sacar una imagen sin bajarlo. */
export function videoPosterUrl(url: string | null | undefined): string | null {
  const parts = parseCloudinaryUrl(url);
  if (!parts || parts.resourceType !== "video") {
    return null;
  }
  const slash = parts.rest.lastIndexOf("/");
  const dir = parts.rest.slice(0, slash + 1);
  const file = parts.rest.slice(slash + 1);
  const dot = file.lastIndexOf(".");
  const jpg = `${dir}${dot > 0 ? file.slice(0, dot) : file}.jpg`;
  return build(parts, [...parts.transforms, VIDEO_POSTER], jpg);
}

/** Si Cloudinary no puede dar la version optimizada (ej. un video muy grande
 * que no transcodifica al vuelo), se muestra el archivo original. Una sola
 * vez: si el original tambien falla, no se reintenta en bucle. */
export function fallBackToOriginal(element: HTMLImageElement | HTMLVideoElement, original: string) {
  if (element.dataset.fellBack || element.src === original) {
    return;
  }
  element.dataset.fellBack = "1";
  element.src = original;
}

/** Version del video para mandar por WhatsApp: en .mp4 (Cloudinary lo
 * convierte), porque un .webm grabado en la app no se reproduce alla. */
export function videoShareUrl<T extends string | null | undefined>(url: T): T {
  const playback = videoPlaybackUrl(url);
  if (!playback || playback === url) {
    return playback;
  }
  return playback.replace(/\.(webm|mov|mkv|3gp|avi|ogv)(\?|$)/i, ".mp4$2") as T;
}
