import { beforeEach, describe, expect, it, vi } from "vitest";

// Cloudinary simulado: se captura lo que se le pediria subir, sin red.
const uploadStreamMock = vi.fn();
vi.mock("cloudinary", () => ({
  v2: {
    config: vi.fn(),
    uploader: {
      upload_stream: (options: Record<string, unknown>, callback: (error?: unknown, result?: unknown) => void) => {
        uploadStreamMock(options);
        return {
          end: () => callback(undefined, { secure_url: "https://res.cloudinary.com/test/x.jpg", public_id: "decs/x" }),
        };
      },
    },
    utils: { api_sign_request: vi.fn(() => "firma") },
  },
}));

const { uploadImage, uploadInvoiceFile, uploadDocumentFile, IMAGE_INCOMING_TRANSFORMATION, isHeifBuffer } = await import("./storage");

const PDF = Buffer.from("%PDF-1.4\n%fake\n");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

beforeEach(() => uploadStreamMock.mockClear());

describe("uploadImage — transformacion de entrada solo para imagenes", () => {
  it("una imagen se guarda ya reducida (1600 px de lado, calidad automatica)", async () => {
    await uploadImage(JPEG, { folder: "decs/evidences" });
    const options = uploadStreamMock.mock.calls[0][0];
    expect(options.resource_type).toBe("image");
    expect(options.transformation).toEqual([{ width: 1600, height: 1600, crop: "limit", quality: "auto" }]);
    expect(options.transformation).toBe(IMAGE_INCOMING_TRANSFORMATION);
  });

  it("con resourceType image explicito y public_id fijo (seed) tambien se reduce", async () => {
    await uploadImage(JPEG, { folder: "decs/activities", resourceType: "image", publicId: "seed-1" });
    const options = uploadStreamMock.mock.calls[0][0];
    expect(options.transformation).toBe(IMAGE_INCOMING_TRANSFORMATION);
    expect(options.public_id).toBe("seed-1");
  });

  it("un video no lleva transformacion de entrada", async () => {
    await uploadImage(Buffer.from("video"), { folder: "decs/evidences", resourceType: "video" });
    const options = uploadStreamMock.mock.calls[0][0];
    expect(options.resource_type).toBe("video");
    expect(options).not.toHaveProperty("transformation");
  });

  it("facturas y documentos (raw) siguen sin transformacion", async () => {
    await uploadInvoiceFile(PDF);
    await uploadDocumentFile(JPEG, "image/jpeg");
    for (const [options] of uploadStreamMock.mock.calls) {
      expect(options.resource_type).toBe("raw");
      expect(options).not.toHaveProperty("transformation");
    }
  });
});

describe("fotos HEIC/HEIF (algunos Android y iPhone)", () => {
  const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(16)]);

  it("se reconocen por sus bytes", () => {
    expect(isHeifBuffer(HEIC)).toBe(true);
    expect(isHeifBuffer(JPEG)).toBe(false);
    expect(isHeifBuffer(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(8)]))).toBe(false);
  });

  it("se guardan como JPG (los navegadores no muestran HEIC), un JPG queda igual", async () => {
    await uploadImage(HEIC, { folder: "decs/evidences" });
    expect(uploadStreamMock.mock.calls[0][0].format).toBe("jpg");
    await uploadImage(JPEG, { folder: "decs/evidences" });
    expect(uploadStreamMock.mock.calls[1][0]).not.toHaveProperty("format");
  });
});
