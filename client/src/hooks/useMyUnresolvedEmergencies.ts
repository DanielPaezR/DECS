import { useCallback, useEffect, useState } from "react";
import { apiClient } from "../api/client";
import type { Emergency } from "../types/emergency";

/**
 * Emergencias asignadas al Trabajador de Campo autenticado que todavia no
 * estan RESUELTA. Solo TRABAJADOR_CAMPO puede quedar asignado a una
 * emergencia (ver USER_NOT_FIELD_WORKER en emergencies.service.ts) — para
 * cualquier otro rol "enabled" debe venir en false, no tiene sentido pedir
 * /emergencies/mine (siempre vacio).
 *
 * Usado tanto para el badge de "Mis emergencias" en el menu (Layout.tsx)
 * como para el banner destacado en Agenda, la pantalla donde aterriza el
 * Trabajador de Campo al entrar (ver HomeRedirect) — cada uno lo llama por
 * su cuenta, sin estado global compartido (mismo criterio que
 * unreadMessageCount en projects, que tampoco es un context). Sin polling:
 * se refresca al montar y cuando quien lo usa llama a refresh() en un punto
 * natural (ej. Layout.tsx lo hace al abrir el menu).
 */
export function useMyUnresolvedEmergencies(enabled: boolean) {
  const [emergencies, setEmergencies] = useState<Emergency[]>([]);

  const refresh = useCallback(() => {
    if (!enabled) {
      setEmergencies([]);
      return;
    }
    apiClient
      .get<{ emergencies: Emergency[] }>("/emergencies/mine")
      .then((response) => {
        setEmergencies(response.data.emergencies.filter((emergency) => emergency.status !== "RESUELTA"));
      })
      .catch(() => {
        // Seccion secundaria (badge/banner): un fallo de red no debe tumbar
        // nada, simplemente no se actualiza hasta el proximo refresh.
      });
  }, [enabled]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { unresolvedEmergencies: emergencies, refresh };
}
