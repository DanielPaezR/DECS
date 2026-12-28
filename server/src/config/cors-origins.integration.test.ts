import { describe, expect, it, vi } from "vitest";
import request from "supertest";

describe("CORS con varias direcciones de la app", () => {
  it("acepta cada direccion de CORS_ORIGIN (separadas por coma) y rechaza otras", async () => {
    vi.resetModules();
    const previous = process.env.CORS_ORIGIN;
    process.env.CORS_ORIGIN = "https://app-vieja.example.com, https://app-nueva.example.com/";
    try {
      const { app } = await import("../app");
      for (const origin of ["https://app-vieja.example.com", "https://app-nueva.example.com"]) {
        const response = await request(app).get("/health").set("Origin", origin);
        expect(response.headers["access-control-allow-origin"]).toBe(origin);
        expect(response.headers["access-control-allow-credentials"]).toBe("true");
      }
      const other = await request(app).get("/health").set("Origin", "https://otro.example.com");
      expect(other.headers["access-control-allow-origin"]).toBeUndefined();
    } finally {
      process.env.CORS_ORIGIN = previous;
      vi.resetModules();
    }
  });
});
