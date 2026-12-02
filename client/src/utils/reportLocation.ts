import { sendOrQueue } from "../offline/outbox";

export type LocationSource = "ACTIVIDAD" | "EVIDENCIA" | "MATERIAL" | "INVENTARIO";

/** Deja un punto en la ruta del dia cuando el trabajador hace algo en un
 * sitio (cambiar el estado de una actividad, subir evidencia, registrar
 * material). Es una accion suya, asi que si hace falta el navegador pide el
 * permiso de ubicacion. Mejor esfuerzo: nunca bloquea ni muestra errores; sin
 * señal queda guardado con la hora real y se envia despues. */
export function reportLocation(userId: string | undefined, source: LocationSource, label?: string): void {
  if (!userId || !("geolocation" in navigator)) {
    return;
  }
  const occurredAt = new Date().toISOString();
  navigator.geolocation.getCurrentPosition(
    (position) => {
      void sendOrQueue({
        userId,
        kind: "location",
        label: label ?? source,
        method: "post",
        url: "/time-entries/auto-check",
        json: {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          source,
          label: label?.slice(0, 200),
          occurredAt,
        },
      }).catch(() => undefined);
    },
    () => undefined,
    { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 },
  );
}
