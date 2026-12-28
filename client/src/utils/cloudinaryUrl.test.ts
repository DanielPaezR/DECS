import { describe, expect, it } from "vitest";
import {
  avatarUrl,
  fallBackToOriginal,
  largeImageUrl,
  originalUrl,
  parseCloudinaryUrl,
  thumbnailUrl,
  videoPlaybackUrl,
  videoPosterUrl,
  videoShareUrl,
} from "./cloudinaryUrl";
import { downloadUrl } from "./mediaDownload";

const BASE = "https://res.cloudinary.com/demo";
const IMG = `${BASE}/image/upload/v1712345678/decs/evidences/foto.jpg`;
const IMG_NO_VERSION = `${BASE}/image/upload/decs/inventory/taladro.png`;
const VIDEO = `${BASE}/video/upload/v1712345678/decs/evidences/clip.mp4`;
const RAW = `${BASE}/raw/upload/v1712345678/decs/invoices/factura.pdf`;

describe("thumbnailUrl / avatarUrl / largeImageUrl", () => {
  it("inserta la transformacion justo despues de /upload/, con y sin version", () => {
    expect(thumbnailUrl(IMG)).toBe(`${BASE}/image/upload/w_400,c_limit,f_auto,q_auto/v1712345678/decs/evidences/foto.jpg`);
    expect(thumbnailUrl(IMG_NO_VERSION)).toBe(`${BASE}/image/upload/w_400,c_limit,f_auto,q_auto/decs/inventory/taladro.png`);
    expect(avatarUrl(IMG)).toBe(`${BASE}/image/upload/w_160,h_160,c_fill,g_face,f_auto,q_auto/v1712345678/decs/evidences/foto.jpg`);
    expect(largeImageUrl(IMG)).toBe(`${BASE}/image/upload/w_1600,c_limit,f_auto,q_auto/v1712345678/decs/evidences/foto.jpg`);
  });

  it("si la URL ya trae transformaciones, la nueva se encadena despues y la URL sigue valida", () => {
    const already = `${BASE}/image/upload/a_90/v1712345678/decs/evidences/foto.jpg`;
    expect(thumbnailUrl(already)).toBe(`${BASE}/image/upload/a_90/w_400,c_limit,f_auto,q_auto/v1712345678/decs/evidences/foto.jpg`);
  });

  it("una carpeta con guion bajo no se confunde con una transformacion", () => {
    const url = `${BASE}/image/upload/mi_carpeta/foto_1.jpg`;
    expect(parseCloudinaryUrl(url)?.transforms).toEqual([]);
    expect(thumbnailUrl(url)).toBe(`${BASE}/image/upload/w_400,c_limit,f_auto,q_auto/mi_carpeta/foto_1.jpg`);
  });

  it("deja igual lo que no es imagen/video de Cloudinary", () => {
    for (const url of [
      RAW,
      "blob:http://localhost:5173/1234-5678",
      "data:image/png;base64,iVBORw0KGgo=",
      "https://res.cloudinary.com/test/tool-incident.jpg",
      "https://example.com/image/upload/foto.jpg",
      "/logo-header-transparent.png",
      "",
    ]) {
      expect(thumbnailUrl(url)).toBe(url);
      expect(avatarUrl(url)).toBe(url);
      expect(largeImageUrl(url)).toBe(url);
    }
    expect(thumbnailUrl(null)).toBeNull();
    expect(thumbnailUrl(undefined)).toBeUndefined();
  });
});

describe("videos", () => {
  it("la miniatura es el primer cuadro como .jpg", () => {
    expect(videoPosterUrl(VIDEO)).toBe(`${BASE}/video/upload/so_0,w_400,c_limit,q_auto/v1712345678/decs/evidences/clip.jpg`);
    expect(videoPosterUrl(`${BASE}/video/upload/clip.MOV`)).toBe(`${BASE}/video/upload/so_0,w_400,c_limit,q_auto/clip.jpg`);
    expect(videoPosterUrl(`${BASE}/video/upload/carpeta.v2/clip`)).toBe(`${BASE}/video/upload/so_0,w_400,c_limit,q_auto/carpeta.v2/clip.jpg`);
  });

  it("sin video de Cloudinary no hay miniatura (null)", () => {
    expect(videoPosterUrl(IMG)).toBeNull();
    expect(videoPosterUrl("blob:http://localhost/abc")).toBeNull();
    expect(videoPosterUrl(null)).toBeNull();
  });

  it("para reproducir solo agrega q_auto (no cambia el formato)", () => {
    expect(videoPlaybackUrl(VIDEO)).toBe(`${BASE}/video/upload/q_auto/v1712345678/decs/evidences/clip.mp4`);
    expect(videoPlaybackUrl(IMG)).toBe(IMG);
    expect(videoPlaybackUrl("https://example.com/v.mp4")).toBe("https://example.com/v.mp4");
  });
});

describe("descarga del original", () => {
  it("quita cualquier transformacion y pide fl_attachment", () => {
    const expected = `${BASE}/image/upload/fl_attachment/v1712345678/decs/evidences/foto.jpg`;
    expect(downloadUrl(IMG)).toBe(expected);
    expect(downloadUrl(thumbnailUrl(IMG))).toBe(expected);
    expect(downloadUrl(largeImageUrl(thumbnailUrl(IMG)))).toBe(expected);
    expect(originalUrl(thumbnailUrl(IMG))).toBe(IMG);
  });

  it("videos y PDF tambien bajan el original; lo que no es Cloudinary queda igual", () => {
    expect(downloadUrl(videoPlaybackUrl(VIDEO))).toBe(`${BASE}/video/upload/fl_attachment/v1712345678/decs/evidences/clip.mp4`);
    expect(downloadUrl(RAW)).toBe(`${BASE}/raw/upload/fl_attachment/v1712345678/decs/invoices/factura.pdf`);
    expect(downloadUrl("https://example.com/foto.jpg")).toBe("https://example.com/foto.jpg");
  });
});

describe("respaldo al original", () => {
  it("si la version optimizada falla, carga el original una sola vez", () => {
    const element = { src: thumbnailUrl(IMG), dataset: {} as Record<string, string> } as unknown as HTMLImageElement;
    fallBackToOriginal(element, IMG);
    expect(element.src).toBe(IMG);
    element.src = "otro-intento";
    fallBackToOriginal(element, IMG);
    expect(element.src).toBe("otro-intento");
  });
});

describe("videoShareUrl", () => {
  it("pide a Cloudinary el video en mp4 para WhatsApp y deja igual lo que no es video de Cloudinary", () => {
    expect(videoShareUrl(`${BASE}/video/upload/v1712345678/decs/evidences/clip.webm`)).toBe(
      `${BASE}/video/upload/q_auto/v1712345678/decs/evidences/clip.mp4`,
    );
    expect(videoShareUrl(VIDEO)).toBe(`${BASE}/video/upload/q_auto/v1712345678/decs/evidences/clip.mp4`);
    expect(videoShareUrl("https://example.com/v.webm")).toBe("https://example.com/v.webm");
  });
});
