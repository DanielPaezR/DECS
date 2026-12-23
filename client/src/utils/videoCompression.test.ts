import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPRESS_FROM_BYTES,
  MAX_VIDEO_SIDE,
  compressVideo,
  compressedVideoName,
  targetVideoSize,
} from "./videoCompression";

describe("targetVideoSize", () => {
  it("no toca videos que ya caben", () => {
    expect(targetVideoSize(1280, 720)).toBeNull();
    expect(targetVideoSize(720, 1280)).toBeNull();
    expect(targetVideoSize(640, 480)).toBeNull();
  });

  it("baja el lado mas largo a MAX_VIDEO_SIDE y deja numeros pares", () => {
    expect(targetVideoSize(1920, 1080)).toEqual({ width: MAX_VIDEO_SIDE, height: 720 });
    expect(targetVideoSize(2160, 3840)).toEqual({ width: 720, height: MAX_VIDEO_SIDE });
    const odd = targetVideoSize(1918, 1078)!;
    expect(odd.width % 2).toBe(0);
    expect(odd.height % 2).toBe(0);
  });
});

describe("compressedVideoName", () => {
  it("cambia la extension a .mp4", () => {
    expect(compressedVideoName("clip.mov")).toBe("clip.mp4");
    expect(compressedVideoName("obra.casa.MP4")).toBe("obra.casa.mp4");
    expect(compressedVideoName("")).toBe("video.mp4");
  });
});

describe("compressVideo", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("devuelve el mismo archivo si es chico", async () => {
    const file = new File([new Uint8Array(1024)], "corto.mp4", { type: "video/mp4" });
    await expect(compressVideo(file)).resolves.toBe(file);
  });

  it("devuelve el mismo archivo si el navegador no tiene WebCodecs", async () => {
    vi.stubGlobal("VideoEncoder", undefined);
    vi.stubGlobal("VideoDecoder", undefined);
    const file = new File([new Uint8Array(COMPRESS_FROM_BYTES + 1)], "largo.mov", { type: "video/quicktime" });
    await expect(compressVideo(file)).resolves.toBe(file);
  });
});
