import { describe, expect, it, vi } from "vitest";
import { compressFormDataImages, needsCompression, scaledSize } from "./imageCompression";

const MB = 1024 * 1024;

describe("needsCompression", () => {
  it("un JPG liviano no se toca; uno pesado si", () => {
    expect(needsCompression({ type: "image/jpeg", size: 0.5 * MB })).toBe(false);
    expect(needsCompression({ type: "image/jpeg", size: 6 * MB })).toBe(true);
  });

  it("HEIC/HEIF siempre (por tipo o por extension, aunque venga sin tipo)", () => {
    expect(needsCompression({ type: "image/heic", size: 2 * MB })).toBe(true);
    expect(needsCompression({ type: "", size: 2 * MB, name: "IMG_001.HEIC" })).toBe(true);
  });

  it("PNG/WEBP (pueden ser iconos con transparencia) solo si pesan mucho", () => {
    expect(needsCompression({ type: "image/png", size: 1 * MB })).toBe(false);
    expect(needsCompression({ type: "image/png", size: 5 * MB })).toBe(true);
  });

  it("videos, PDF y GIF nunca", () => {
    expect(needsCompression({ type: "video/mp4", size: 40 * MB })).toBe(false);
    expect(needsCompression({ type: "application/pdf", size: 10 * MB })).toBe(false);
    expect(needsCompression({ type: "image/gif", size: 10 * MB })).toBe(false);
  });
});

describe("scaledSize", () => {
  it("deja el lado mas largo en 1600 px manteniendo la proporcion", () => {
    expect(scaledSize(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(scaledSize(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe("compressFormDataImages", () => {
  it("reemplaza solo las fotos pesadas y deja el resto igual y en orden", async () => {
    const big = new File([new Uint8Array(2 * MB)], "foto.jpg", { type: "image/jpeg" });
    const video = new File([new Uint8Array(10)], "v.mp4", { type: "video/mp4" });
    const form = new FormData();
    form.append("description", "Tablero listo");
    form.append("image", big);
    form.append("video", video);

    const small = new File([new Uint8Array(100)], "foto.jpg", { type: "image/jpeg" });
    const compress = vi.fn().mockResolvedValue(small);
    const result = await compressFormDataImages(form, compress);

    expect(compress).toHaveBeenCalledTimes(1);
    const entries = [...result.entries()];
    expect(entries.map(([key]) => key)).toEqual(["description", "image", "video"]);
    expect(entries[0][1]).toBe("Tablero listo");
    expect((entries[1][1] as File).size).toBe(100);
    expect((entries[2][1] as File).name).toBe("v.mp4");
  });

  it("si no hay nada que reducir devuelve el mismo FormData", async () => {
    const form = new FormData();
    form.append("image", new File([new Uint8Array(10)], "p.jpg", { type: "image/jpeg" }));
    const compress = vi.fn();
    expect(await compressFormDataImages(form, compress)).toBe(form);
    expect(compress).not.toHaveBeenCalled();
  });
});
