import { prisma } from "../config/prisma";

// Con tokens de acceso de 12 horas, desactivar a alguien no bastaria: su token
// seguiria sirviendo hasta vencer. Por eso cada peticion confirma que la cuenta
// sigue activa; el resultado se guarda 30 s para no consultar la base en cada
// llamada, y se olvida al instante cuando alguien activa o desactiva la cuenta.
const TTL_MS = 30 * 1000;
const cache = new Map<string, { active: boolean; expiresAt: number }>();

export async function isUserActive(userId: string): Promise<boolean> {
  const cached = cache.get(userId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.active;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isActive: true } });
  const active = Boolean(user?.isActive);
  cache.set(userId, { active, expiresAt: Date.now() + TTL_MS });
  return active;
}

export function forgetUserActivity(userId: string): void {
  cache.delete(userId);
}
