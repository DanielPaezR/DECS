import { describe, expect, it } from "vitest";
import { ensureFileContentMatchesDeclaredType } from "./storage";

const REAL_PDF_HEADER = Buffer.from("%PDF-1.4\n%âãÏÓ\n1 0 obj", "latin1");
const REAL_JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const REAL_PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const REAL_WEBP_HEADER = Buffer.concat([
  Buffer.from("RIFF", "latin1"),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP", "latin1"),
]);
const HTML_WITH_SCRIPT = Buffer.from("<html><body><script>alert(document.cookie)</script></body></html>", "utf8");

describe("ensureFileContentMatchesDeclaredType — magic bytes reales vs. Content-Type declarado", () => {
  it("acepta un PDF real declarado como application/pdf", () => {
    expect(() => ensureFileContentMatchesDeclaredType(REAL_PDF_HEADER, "application/pdf")).not.toThrow();
  });

  it("acepta un JPEG real declarado como image/jpeg", () => {
    expect(() => ensureFileContentMatchesDeclaredType(REAL_JPEG_HEADER, "image/jpeg")).not.toThrow();
  });

  it("acepta un PNG real declarado como image/png", () => {
    expect(() => ensureFileContentMatchesDeclaredType(REAL_PNG_HEADER, "image/png")).not.toThrow();
  });

  it("acepta un WEBP real declarado como image/webp", () => {
    expect(() => ensureFileContentMatchesDeclaredType(REAL_WEBP_HEADER, "image/webp")).not.toThrow();
  });

  it("rechaza HTML con script disfrazado de application/pdf (el caso real que preocupa: facturas/documentos, resource_type raw, sin sanitizar por Cloudinary)", () => {
    expect(() => ensureFileContentMatchesDeclaredType(HTML_WITH_SCRIPT, "application/pdf")).toThrow();
  });

  it("rechaza HTML disfrazado de image/jpeg", () => {
    expect(() => ensureFileContentMatchesDeclaredType(HTML_WITH_SCRIPT, "image/jpeg")).toThrow();
  });

  it("rechaza un PNG real re-declarado como application/pdf (contenido real no coincide con el tipo declarado)", () => {
    expect(() => ensureFileContentMatchesDeclaredType(REAL_PNG_HEADER, "application/pdf")).toThrow();
  });

  it("un mimetype no reconocido no revienta (deja pasar — el fileFilter de multer ya lo habria rechazado antes)", () => {
    expect(() => ensureFileContentMatchesDeclaredType(HTML_WITH_SCRIPT, "application/unknown")).not.toThrow();
  });
});
