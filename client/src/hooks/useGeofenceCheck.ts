import { useEffect } from "react";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { canPunchTimeClock } from "../types/auth";

/** Pide la ubicacion y llama a /time-entries/auto-check. Esto NO marca
 * ENTRADA/SALIDA — solo actualiza la ultima ubicacion conocida y, si aplica,
 * deja un registro de referencia de proximidad a la oficina (ver
 * GeofenceProximityLog en el backend). El marcado real siempre lo hace el
 * trabajador a mano. Nunca molesta al usuario: sin geolocalizacion
 * disponible, permiso denegado, o error de red, simplemente no hace nada —
 * esto corre en segundo plano. */
/** Solo si el permiso de ubicacion YA esta concedido. Este chequeo corre solo
 * (al abrir la app y al volver a ella): si pidiera el permiso, en iPhone/iPad
 * -- que no siempre lo recuerdan entre aperturas -- saldria el aviso cada vez
 * que entran. La ubicacion se pide de verdad solo al marcar (accion del usuario). */
async function hasGrantedLocation(): Promise<boolean> {
  try {
    if (!navigator.permissions?.query) {
      return false;
    }
    const status = await navigator.permissions.query({ name: "geolocation" });
    return status.state === "granted";
  } catch {
    return false;
  }
}

async function checkGeofence() {
  if (!("geolocation" in navigator) || !(await hasGrantedLocation())) {
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (position) => {
      void apiClient
        .post("/time-entries/auto-check", {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        })
        .catch(() => undefined);
    },
    () => undefined,
    { enableHighAccuracy: true, maximumAge: 60_000, timeout: 15_000 },
  );
}

/** Al montar (abrir la app) y cada vez que vuelve a foreground, si el usuario
 * puede marcar horario (todos menos Gerente, ver canPunchTimeClock),
 * registra su proximidad a la oficina como referencia. Silencioso por
 * diseno: sin loaders ni popups, el usuario sigue usando la app normal — y
 * sigue marcando ENTRADA/SALIDA siempre a mano. */
export function useGeofenceCheck() {
  const { user } = useAuth();
  const role = user?.role;

  useEffect(() => {
    if (!role || !canPunchTimeClock(role)) {
      return;
    }

    void checkGeofence();

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        void checkGeofence();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    // Mientras la app esta abierta en pantalla, un punto cada 2 minutos (el
    // servidor solo lo guarda durante la jornada). Con la app cerrada o la
    // pantalla apagada el telefono no deja correr esto (limite de las PWA).
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkGeofence();
      }
    }, 2 * 60 * 1000);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.clearInterval(interval);
    };
  }, [role]);
}
