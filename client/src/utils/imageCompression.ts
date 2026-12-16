/**
 * Fotos: se reducen en el mismo celular antes de subirlas. Una foto de 3-25 MB
 * queda en ~300-500 KB (1600 px de lado, lo mismo que guarda el servidor), sube
 * 10-20 veces mas rapido con datos moviles y nunca pasa del limite del
 * servidor. Si el celular no puede leer la foto (ej. HEIC en algunos Android)
 * se sube tal cual: el servidor la acepta y Cloudinary la convierte.
 */

export const MAX_IMAGE_SIDE = 1600;
const JPEG_QUALITY = 0.82;
// Por debajo de esto ya es liviana: no vale la pena tocarla.
const SMALL_JPEG_BYTES = 1024 * 1024;
// PNG/WEBP pueden tener transparencia (iconos): solo se tocan si pesan mucho.
const SMALL_PNG_WEBP_BYTES = 3 * 1024 * 1024;

export function needsCompression(file: { type: string; size: number; name?: string }): boolean {
  const type = file.type.toLowerCase();
  const isHeif = type === "image/heic" || type === "image/heif" || /\.(heic|heif)$/i.test(file.name ?? "");
  if (isHeif) {
    return true;
  }
  if (!type.startsWith("image/") || type === "image/gif" || type === "image/svg+xml") {
    return false;
  }
  if (type === "image/jpeg" || type === "image/jpg") {
    return file.size > SMALL_JPEG_BYTES;
  }
  if (type === "image/png" || type === "image/webp") {
    return file.size > SMALL_PNG_WEBP_BYTES;
  }
  return true;
}

export function scaledSize(width: number, height: number, maxSide = MAX_IMAGE_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide) {
    return { width, height };
  }
  const ratio = maxSide / longest;
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image": respeta la rotacion EXIF (si no, salen fotos acostadas).
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Sigue con <img> (Safari viejo).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Devuelve la foto reducida a JPG, o la original si no se pudo o no conviene. */
export async function compressImage(file: File): Promise<File> {
  if (!needsCompression(file) || typeof document === "undefined") {
    return file;
  }
  try {
    const decoded = await decode(file);
    try {
      const { width, height } = scaledSize(decoded.width, decoded.height);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        return file;
      }
      // Fondo blanco: un PNG transparente no queda negro al pasarlo a JPG.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      context.drawImage(decoded.source, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
      canvas.width = 0;
      canvas.height = 0;
      const isSupportedOriginal = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
      if (!blob || (isSupportedOriginal && blob.size >= file.size)) {
        return file;
      }
      const name = (file.name || "foto").replace(/\.[^.]+$/, "") + ".jpg";
      return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
    } finally {
      decoded.release();
    }
  } catch {
    return file;
  }
}

/**
 * Reduce las fotos que vayan en un FormData (los videos y PDF no se tocan).
 * Si no hay nada que reducir devuelve el mismo FormData.
 */
export async function compressFormDataImages(
  formData: FormData,
  compress: (file: File) => Promise<File> = compressImage,
): Promise<FormData> {
  const entries = [...formData.entries()];
  if (!entries.some(([, value]) => value instanceof File && needsCompression(value))) {
    return formData;
  }
  const next = new FormData();
  for (const [key, value] of entries) {
    if (value instanceof File && needsCompression(value)) {
      const file = await compress(value);
      next.append(key, file, file.name);
    } else {
      next.append(key, value);
    }
  }
  return next;
}
