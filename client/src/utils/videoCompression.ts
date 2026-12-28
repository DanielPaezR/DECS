/**
 * Comprime un video del celular ANTES de subirlo a Cloudinary.
 *
 * Las fotos ya se reducen (imageCompression.ts en el cliente y la
 * transformacion de entrada en el servidor), pero los videos se subian tal
 * cual salian de la camara: 1080p o 4K a 15-40 Mbps, o sea 50-100 MB por
 * minuto. Cada MB guardado y cada vez que alguien lo ve gasta creditos de
 * Cloudinary, y ademas tarda mucho en subir con mala señal en la obra.
 *
 * Aqui se re-codifica en el propio telefono (WebCodecs, via mediabunny) a
 * maximo 1280 px de lado, H.264 + AAC en MP4, calidad media: para ver una
 * evidencia de trabajo sobra y pesa ~5-10 veces menos.
 *
 * Nunca bloquea la subida: si el navegador no puede (sin WebCodecs, codec no
 * soportado, archivo raro, error a mitad), se sube el original como antes.
 * Tampoco se usa el resultado si no quedo bastante mas liviano.
 */

/** Lado mas largo del video comprimido, en px (720p horizontal o vertical). */
export const MAX_VIDEO_SIDE = 1280;

/** Videos mas chicos que esto ya pesan poco: se suben tal cual. */
export const COMPRESS_FROM_BYTES = 8 * 1024 * 1024;

/** Solo se usa el comprimido si pesa menos de esta fraccion del original. */
const MIN_SAVING_RATIO = 0.85;

/** Un video que ya mide 1280 px o menos y va por debajo de esto (bits por
 * segundo) ya esta liviano, como los que graba la grabadora de la app (720p,
 * ~1.2 Mbps): no se vuelve a codificar. */
export const LIGHT_BITRATE = 2_500_000;

/** ¿El navegador tiene lo minimo para comprimir video (WebCodecs)? */
export function canCompressVideoHere(): boolean {
  return typeof globalThis.VideoEncoder === "function" && typeof globalThis.VideoDecoder === "function";
}

/** Nombre del archivo comprimido: mismo nombre, extension .mp4. */
export function compressedVideoName(name: string): string {
  const base = (name || "video").replace(/\.[^./]+$/, "");
  return `${base || "video"}.mp4`;
}

/** Dimensiones de salida: el lado mas largo a MAX_VIDEO_SIDE, numeros pares
 * (H.264 los exige). null si el video ya es de ese tamaño o menor. */
export function targetVideoSize(width: number, height: number): { width: number; height: number } | null {
  const longest = Math.max(width, height);
  if (!width || !height || longest <= MAX_VIDEO_SIDE) {
    return null;
  }
  const scale = MAX_VIDEO_SIDE / longest;
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/**
 * Devuelve el video comprimido, o el MISMO archivo si no hace falta o no se
 * puede. onProgress va de 0 a 1.
 */
export async function compressVideo(file: File, onProgress?: (fraction: number) => void): Promise<File> {
  if (file.size < COMPRESS_FROM_BYTES || !canCompressVideoHere()) {
    return file;
  }
  try {
    // Import dinamico: la libreria solo se descarga cuando alguien sube un video.
    const {
      ALL_FORMATS,
      BlobSource,
      BufferTarget,
      Conversion,
      Input,
      Mp4OutputFormat,
      Output,
      QUALITY_MEDIUM,
      canEncodeAudio,
      canEncodeVideo,
    } = await import("mediabunny");

    if (!(await canEncodeVideo("avc"))) {
      return file;
    }
    const keepAudio = await canEncodeAudio("aac");

    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      return file;
    }
    const seconds = await input.computeDuration();
    if (
      !targetVideoSize(videoTrack.displayWidth, videoTrack.displayHeight) &&
      seconds > 0 &&
      (file.size * 8) / seconds <= LIGHT_BITRATE
    ) {
      return file;
    }
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });

    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      video: (track) => {
        const size = targetVideoSize(track.displayWidth, track.displayHeight);
        return {
          ...(size ? { width: size.width, height: size.height, fit: "contain" as const } : {}),
          codec: "avc",
          quality: QUALITY_MEDIUM,
          forceTranscode: true,
        };
      },
      audio: keepAudio ? { codec: "aac" } : { discard: true },
      showWarnings: false,
    });
    if (!conversion.isValid) {
      return file;
    }
    if (onProgress) {
      conversion.onProgress = (progress) => onProgress(Math.min(1, Math.max(0, progress)));
    }
    await conversion.execute();

    const buffer = target.buffer;
    if (!buffer || buffer.byteLength === 0 || buffer.byteLength > file.size * MIN_SAVING_RATIO) {
      return file;
    }
    return new File([buffer], compressedVideoName(file.name), {
      type: "video/mp4",
      lastModified: file.lastModified,
    });
  } catch {
    // Cualquier falla: se sube el original, como antes de este cambio.
    return file;
  }
}
