import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { apiClient } from "../api/client";
import { ALERTS_REFRESH_EVENT, EMPTY_ALERT_COUNTS } from "../types/alerts";
import type { AlertCounts } from "../types/alerts";

const POLL_INTERVAL_MS = 45_000;

/** Pendientes por atender (solicitudes de materiales/tanqueada, evidencias...)
 * para los "punticos" del menu, estilo WhatsApp. Se refresca al montar, al
 * cambiar de pantalla, al volver a la pestaña, cada 45 s, y apenas llega un
 * push (el service worker avisa con un mensaje). Tambien pone el numero sobre
 * el icono de la app instalada donde el navegador lo soporta. */
export function useNavAlerts(enabled: boolean) {
  const [counts, setCounts] = useState<AlertCounts>(EMPTY_ALERT_COUNTS);
  const location = useLocation();

  const refresh = useCallback(() => {
    if (!enabled) {
      return;
    }
    apiClient
      .get<{ counts: AlertCounts }>("/alerts")
      .then((response) => setCounts(response.data.counts))
      .catch(() => {
        // Secundario: un fallo de red no debe tumbar nada, queda el ultimo valor.
      });
  }, [enabled]);

  useEffect(() => {
    refresh();
  }, [refresh, location.pathname]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS);
    function handleVisibility() {
      if (document.visibilityState === "visible") {
        refresh();
      }
    }
    function handleServiceWorkerMessage(event: MessageEvent) {
      if ((event.data as { type?: string } | undefined)?.type === "push-received") {
        refresh();
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", refresh);
    window.addEventListener(ALERTS_REFRESH_EVENT, refresh);
    navigator.serviceWorker?.addEventListener("message", handleServiceWorkerMessage);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(ALERTS_REFRESH_EVENT, refresh);
      navigator.serviceWorker?.removeEventListener("message", handleServiceWorkerMessage);
    };
  }, [enabled, refresh]);

  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);

  // Badge del icono de la app instalada (Android/Chrome/Edge, no iOS Safari).
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (!enabled) {
      return;
    }
    if (total > 0) {
      nav.setAppBadge?.(total)?.catch(() => undefined);
    } else {
      nav.clearAppBadge?.()?.catch(() => undefined);
    }
  }, [enabled, total]);

  return { counts, total, refresh };
}
