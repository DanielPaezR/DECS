/// <reference lib="webworker" />
import { clientsClaim } from "workbox-core";
import { createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare let self: ServiceWorkerGlobalScope;

// vite-plugin-pwa (injectManifest) reemplaza esto por la lista real de
// archivos del build en tiempo de compilacion.
precacheAndRoute(self.__WB_MANIFEST);

// Fallback de navegacion para que rutas del cliente (ej. /projects/123) sirvan
// el index.html precacheado en vez de fallar offline. /api y /uploads viven
// en otro origen (el backend) asi que ni siquiera pasan por este service
// worker, pero se excluyen explicitamente igual como documentacion/defensa.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/uploads\//],
  }),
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
