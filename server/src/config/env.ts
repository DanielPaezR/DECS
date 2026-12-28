import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}`);
  }
  return value;
}

/** Ninguna sesion dura menos de 12 horas, sin importar lo que diga la variable
 * de entorno: con 15 minutos (el valor que tenia Railway) cada renovacion
 * silenciosa fallida (cookie de otro dominio bloqueada, dos pestañas
 * renovando a la vez...) mandaba a la persona al inicio de sesion. */
export const MIN_ACCESS_TOKEN_SECONDS = 12 * 60 * 60;

/** "15m" / "12h" / "2d" / "3600" (segundos) -> segundos; null si no se entiende. */
export function parseDurationSeconds(raw: string): number | null {
  const match = /^\s*(\d+)\s*([smhd]?)\s*$/i.exec(raw);
  if (!match) {
    return null;
  }
  const unit = { "": 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2].toLowerCase() as "" | "s" | "m" | "h" | "d"];
  return Number(match[1]) * unit;
}

export function resolveAccessTokenSeconds(raw: string | undefined): number {
  const parsed = raw ? parseDurationSeconds(raw) : null;
  return Math.max(parsed ?? MIN_ACCESS_TOKEN_SECONDS, MIN_ACCESS_TOKEN_SECONDS);
}

function parseOrigins(value: string): string | string[] {
  const origins = value
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return origins.length === 1 ? origins[0] : origins;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required("DATABASE_URL"),
  jwtAccessSecret: required("JWT_ACCESS_SECRET"),
  jwtRefreshSecret: required("JWT_REFRESH_SECRET"),
  jwtAccessExpiresInSeconds: resolveAccessTokenSeconds(process.env.JWT_ACCESS_EXPIRES_IN),
  jwtRefreshExpiresInDays: Number(process.env.JWT_REFRESH_EXPIRES_IN_DAYS ?? 30),
  // Una o varias direcciones de la app separadas por coma (ej. mientras se
  // pasa la app de una direccion a otra, las dos funcionan a la vez).
  corsOrigin: parseOrigins(process.env.CORS_ORIGIN ?? "http://localhost:5173"),
  // Rate limiting de /api/auth/login (defensa contra fuerza bruta /
  // credential stuffing). Configurable por env solo para poder acortar la
  // ventana en tests (ver server/.env.test) sin tocar el default de
  // producción (10 intentos / 15 min por IP).
  loginRateLimitWindowMs: Number(process.env.LOGIN_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
  loginRateLimitMax: Number(process.env.LOGIN_RATE_LIMIT_MAX ?? 10),
  vapidPublicKey: required("VAPID_PUBLIC_KEY"),
  vapidPrivateKey: required("VAPID_PRIVATE_KEY"),
  vapidSubject: required("VAPID_SUBJECT"),
  cloudinaryCloudName: required("CLOUDINARY_CLOUD_NAME"),
  cloudinaryApiKey: required("CLOUDINARY_API_KEY"),
  cloudinaryApiSecret: required("CLOUDINARY_API_SECRET"),
};
