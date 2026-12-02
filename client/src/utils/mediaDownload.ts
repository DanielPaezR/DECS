/** Enlace que fuerza la descarga del archivo original (Cloudinary:
 * fl_attachment) en vez de abrirlo en el navegador. */
export function downloadUrl(url: string): string {
  return url.includes("/upload/") ? url.replace("/upload/", "/upload/fl_attachment/") : url;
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
