/**
 * Guarda el access token en memoria y, como respaldo, en localStorage: algunos
 * navegadores (Safari, modo privado...) bloquean la cookie de renovacion por
 * venir de otro dominio, y sin este respaldo la persona volvia al inicio de
 * sesion al recargar o al reabrir la app. El token dura 12 h y se borra al
 * cerrar sesion. Tambien expone un hook para que el cliente HTTP notifique
 * cuando una sesión deja de ser válida, sin acoplar api/client.ts al
 * AuthContext de React.
 */
const STORAGE_KEY = "decs-access-token";

let accessToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  try {
    if (token) {
      localStorage.setItem(STORAGE_KEY, token);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // sin almacenamiento disponible: queda solo en memoria
  }
}

/** El token guardado, solo si todavia no vencio (el JWT trae su vencimiento). */
export function getStoredAccessToken(): string | null {
  try {
    const token = localStorage.getItem(STORAGE_KEY);
    if (!token) {
      return null;
    }
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    return payload.exp && payload.exp * 1000 > Date.now() ? token : null;
  } catch {
    return null;
  }
}

export function onUnauthorized(handler: () => void): void {
  unauthorizedHandler = handler;
}

export function notifyUnauthorized(): void {
  unauthorizedHandler?.();
}
