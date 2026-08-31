import rateLimit from "express-rate-limit";
import { env } from "../config/env";
import { ErrorCode } from "../utils/errorCodes";

// /api/auth/login no tenia ningun throttling — expuesto a fuerza bruta /
// credential stuffing sin limite. Cuenta TODOS los intentos (exitosos y
// fallidos) por IP, no solo los fallidos: un atacante que acierta la
// contraseña en el intento 50 igual debio pasar por 49 intentos throttleados
// antes. Responde con el mismo shape que error.middleware.ts para que el
// cliente lo mapee igual que cualquier otro ApiError.
//
// Factory (no solo una instancia fija) para que el test de este middleware
// pueda construir su propia instancia con window/max chicos sin tocar la
// instancia real que usa auth.routes.ts — esa instancia es un singleton en
// memoria compartido por todo el proceso, compartirla con los tests haria
// que los ~18 logins que disparan los tests de auth/permisos la agotaran y
// tumbaran esos tests con 429 por una razon ajena a lo que prueban.
export function createLoginRateLimiter(options?: { windowMs?: number; max?: number }) {
  return rateLimit({
    windowMs: options?.windowMs ?? env.loginRateLimitWindowMs,
    max: options?.max ?? env.loginRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        errorCode: ErrorCode.TOO_MANY_REQUESTS,
        message: "Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde.",
      });
    },
  });
}

export const loginRateLimiter = createLoginRateLimiter();
