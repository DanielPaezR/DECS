import { parseCloudinaryUrl } from "./cloudinaryUrl";

/** Enlace que fuerza la descarga del archivo ORIGINAL (Cloudinary:
 * fl_attachment) en vez de abrirlo en el navegador. Si la URL trae
 * transformaciones (miniatura, vista grande...) se quitan: se baja el
 * archivo tal como se subio. Las URLs que no son de Cloudinary quedan igual. */
export function downloadUrl(url: string): string {
  const parts = parseCloudinaryUrl(url);
  if (!parts) {
    return url;
  }
  return `${parts.base}fl_attachment/${parts.rest}${parts.suffix}`;
}

/** Descarga varios archivos uno tras otro (el navegador bloquea muchas
 * descargas simultaneas). */
export async function downloadAll(urls: string[]): Promise<void> {
  for (const url of urls) {
    const link = document.createElement("a");
    link.href = downloadUrl(url);
    link.rel = "noopener";
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
}
