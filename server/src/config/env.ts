import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}`);
  }
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required("DATABASE_URL"),
  jwtAccessSecret: required("JWT_ACCESS_SECRET"),
  jwtRefreshSecret: required("JWT_REFRESH_SECRET"),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? "15m",
  jwtRefreshExpiresInDays: Number(process.env.JWT_REFRESH_EXPIRES_IN_DAYS ?? 30),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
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
  // Clave de "Token-based authentication" de Cloudinary (Settings →
  // Security, no es el api_secret) — la usan las URLs firmadas con
  // expiración de documentos/facturas/evidencias (ver
  // config/storage.ts::buildSignedDeliveryUrl). Hay que generarla en el
  // dashboard de Cloudinary y habilitar esa opción; sin eso, Cloudinary
  // rechaza el token aunque el código lo genere bien.
  cloudinaryAuthTokenKey: required("CLOUDINARY_AUTH_TOKEN_KEY"),
};
