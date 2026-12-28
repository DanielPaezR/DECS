/// <reference lib="webworker" />
import { clientsClaim } from "workbox-core";
import { createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

// Mismo nombre que API_CACHE_NAME en offline/session.ts (el cliente lo borra al cerrar sesion).
const API_CACHE = "decs-api-get";
const API_NETWORK_TIMEOUT_MS = 10000;
// Lo que no se guarda: descargas de informes y contadores que cambian solos.
const API_NOT_CACHED = [/\/export(\?|$)/, /^\/api\/alerts/, /^\/api\/push/, /^\/api\/auth\//];

declare let self: ServiceWorkerGlobalScope;

/** Copia guardada marcada como tal: la app muestra el aviso "sin conexion"
 * (los datos pueden estar viejos) en vez de mostrarlos como si fueran de ahora.
 * Misma cabecera que STALE_CACHE_HEADER en api/client.ts; se expone por CORS
 * porque la API vive en otro dominio. */
function markStale(cached: Response): Response {
  const headers = new Headers(cached.headers);
  headers.set("X-Decs-Cache", "1");
  const exposed = headers.get("Access-Control-Expose-Headers");
  headers.set("Access-Control-Expose-Headers", exposed ? `${exposed}, X-Decs-Cache` : "X-Decs-Cache");
  return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
}

// vite-plugin-pwa (injectManifest) reemplaza esto por la lista real de
// archivos del build en tiempo de compilacion.
precacheAndRoute(self.__WB_MANIFEST);

// Fallback de navegacion para que rutas del cliente (ej. /projects/123) sirvan
// el index.html precacheado en vez de fallar offline. /api y /uploads viven
// en otro origen (el backend) asi que ni siquiera pasan por este service
// worker, pero se excluyen explicitamente igual como documentacion/defensa.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    // /privacidad.html es una pagina suelta (politica de privacidad), no de la app.
    denylist: [/^\/api\//, /^\/uploads\//, /^\/privacidad/],
  }),
);

/**
 * Datos de la API para ver SIN conexion: red primero (siempre lo mas fresco) y,
 * si el servidor no responde (sin internet, timeout, o la pagina de error del
 * hosting: 5xx / 404 sin JSON), la ultima copia guardada. Solo GET.
 */
registerRoute(
  ({ url, request }) =>
    request.method === "GET" && url.pathname.startsWith("/api/") && !API_NOT_CACHED.some((pattern) => pattern.test(url.pathname + url.search)),
  async ({ request }) => {
    const cache = await caches.open(API_CACHE);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), API_NETWORK_TIMEOUT_MS);
      const response = await fetch(request, { signal: controller.signal });
      clearTimeout(timer);
      if (response.ok) {
        try {
          await cache.put(request, response.clone());
        } catch {
          // Sin espacio o respuesta no guardable: la respuesta buena igual se entrega.
        }
        return response;
      }
      const isHostingError =
        response.status >= 502 || (response.status === 404 && !(response.headers.get("content-type") ?? "").includes("json"));
      if (isHostingError) {
        const cached = await cache.match(request);
        if (cached) {
          return markStale(cached);
        }
      }
      return response;
    } catch (error) {
      const cached = await cache.match(request);
      if (cached) {
        return markStale(cached);
      }
      throw error;
    }
  },
);

self.skipWaiting();
clientsClaim();

interface PushPayload {
  title: string;
  body: string;
  url?: string;
}

self.addEventListener("push", (event) => {
  if (!event.data) {
    return;
  }

  let payload: PushPayload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: "/pwa-192x192.png",
        badge: "/pwa-192x192.png",
        data: { url: payload.url ?? "/" },
      }),
      // Las pestañas abiertas refrescan sus contadores (ver useNavAlerts.ts).
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
          client.postMessage({ type: "push-received" });
        }
      }),
    ]),
  );
});

// Background Sync (ver offline/evidenceQueue.ts): no soportado en todos los
// navegadores (Safari/iOS no lo tiene) y no esta en las lib types default de
// TS para service workers, por eso el cast puntual aca en vez de un @ts-ignore
// o "any" suelto. El SW mismo NO sube el archivo -- eso requeriria manejar el
// token de acceso (y su refresh) aca adentro, que es fragil y duplicaria
// logica que ya existe y funciona en el cliente. Solo le avisa a cualquier
// pestaña abierta que reintente; si no hay ninguna abierta, no pasa nada (el
// evento "online" del propio cliente cubre ese caso cuando la abra de nuevo).
interface SyncEvent extends ExtendableEvent {
  readonly tag: string;
}
(self as unknown as { addEventListener(type: "sync", listener: (event: SyncEvent) => void): void }).addEventListener(
  "sync",
  (event) => {
    if (event.tag === "evidence-upload-queue") {
      event.waitUntil(
        self.clients.matchAll({ type: "window" }).then((clientList) => {
          for (const client of clientList) {
            client.postMessage({ type: "flush-evidence-queue" });
          }
        }),
      );
    }
  },
);

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string } | undefined)?.url ?? "/";
  const targetUrl = new URL(url, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      // Enfocar una ventana ya abierta no la lleva a la pantalla de la
      // notificacion si estaba en otra ruta (ej. el trabajador tenia Agenda
      // abierta cuando llega el push de una emergencia asignada) -- hay que
      // navegarla ademas de enfocarla, no alcanza con .focus() solo.
      for (const windowClient of clientList) {
        if ("focus" in windowClient) {
          if ("navigate" in windowClient) {
            windowClient.navigate(targetUrl).catch(() => undefined);
          }
          return windowClient.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
