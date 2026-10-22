import type { User } from "../types/auth";
import type { FeaturePermissions } from "../types/permissions";

/** Cache del servidor de GETs que mantiene el service worker (ver sw.ts). */
export const API_CACHE_NAME = "decs-api-get";

const SESSION_KEY = "decs-last-session";

interface CachedSession {
  user: User;
  permissions: FeaturePermissions | null;
}

/** Ultimo usuario conocido: permite abrir la app SIN conexion (el servidor
 * esta caido y no se puede renovar la sesion) y seguir trabajando. Solo se
 * usa para mostrar la app; sin red no hay token, y al volver el servicio la
 * primera peticion renueva la sesion con la cookie de siempre. */
export function saveCachedSession(user: User, permissions: FeaturePermissions | null): void {
  try {
    const session: CachedSession = { user, permissions };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // almacenamiento no disponible: la app funciona igual, solo sin modo sin conexion al abrir
  }
}

export function loadCachedSession(): CachedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as CachedSession) : null;
  } catch {
    return null;
  }
}

/** Al cerrar sesion (o iniciar otra) se borran los datos guardados: nadie debe
 * ver lo de otra persona en un celular compartido. */
export async function clearOfflineData(): Promise<void> {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignorar
  }
  try {
    if ("caches" in window) {
      await caches.delete(API_CACHE_NAME);
    }
  } catch {
    // ignorar
  }
}
