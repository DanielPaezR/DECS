import { createContext, useContext } from "react";
import { EMPTY_ALERT_COUNTS } from "../types/alerts";
import type { AlertCounts } from "../types/alerts";

/** Los mismos pendientes del menu (useNavAlerts en Layout), para que las
 * pantallas de adentro pongan el puntico en la pestaña o carpeta exacta sin
 * volver a pedirlos. */
export const NavAlertsContext = createContext<AlertCounts>(EMPTY_ALERT_COUNTS);

export function useNavAlertCounts(): AlertCounts {
  return useContext(NavAlertsContext);
}
