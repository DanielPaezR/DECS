import { useCallback, useEffect, useState } from "react";
import { onServerReconnected } from "../offline/connectivity";
import { flushOutbox, listOutbox, subscribeOutbox } from "../offline/outbox";
import type { OutboxItem } from "../offline/outbox";

const SYNC_INTERVAL_MS = 30_000;

/** Lista de envios pendientes de la persona + los disparadores que los mandan
 * solos: al montar, cuando vuelve la conexion con el servidor, al volver a la
 * pestaña, y cada 30 s como red de seguridad. Se usa una vez en Layout. */
export function useOutbox(userId: string | undefined) {
  const [items, setItems] = useState<OutboxItem[]>([]);

  const refresh = useCallback(() => {
    if (!userId) {
      setItems([]);
      return;
    }
    // Los puntos de ubicacion se envian solos y no se muestran como pendientes.
    void listOutbox(userId).then((all) => setItems(all.filter((item) => item.kind !== "location")));
  }, [userId]);

  useEffect(() => {
    refresh();
    return subscribeOutbox(refresh);
  }, [refresh]);

  useEffect(() => {
    if (!userId) {
      return undefined;
    }
    const sync = () => void flushOutbox(userId);
    sync();
    const interval = window.setInterval(sync, SYNC_INTERVAL_MS);
    const stopReconnect = onServerReconnected(sync);
    function handleVisibility() {
      if (document.visibilityState === "visible") {
        sync();
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(interval);
      stopReconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [userId]);

  return { items, refresh };
}
