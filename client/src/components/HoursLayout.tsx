import { Navigate, Outlet } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { getHoursTabs } from "../utils/hoursTabs";
import { BottomTabBar } from "./BottomTabBar";
import { useNavAlertCounts } from "../context/NavAlertsContext";

function useHoursTabs() {
  const { user, permissions } = useAuth();
  // null (todavia no cargo) no oculta nada, mismo criterio que Layout.tsx.
  const hasUsersFeature = permissions === null || permissions.USUARIOS;
  return user ? getHoursTabs(user.role, hasUsersFeature) : [];
}

/** /hours: manda a la primera pestaña disponible para el rol. */
export function HoursIndexRedirect() {
  const tabs = useHoursTabs();
  return <Navigate to={tabs[0]?.to ?? "/"} replace />;
}

/** Layout de la seccion "Horas": el contenido de cada pestaña arriba y una
 * barra de pestañas fija abajo (estilo app movil) en vez de un item de menu
 * hamburguesa por cada pantalla relacionada con horas. Con una sola pestaña
 * disponible (ej. un trabajador) no se muestra la barra. */
export function HoursLayout() {
  const { t } = useTranslation(["hours"]);
  const tabs = useHoursTabs();
  const alertCounts = useNavAlertCounts();

  if (tabs.length === 0) {
    return <Navigate to="/" replace />;
  }

  const showBar = tabs.length > 1;

  return (
    <div className={showBar ? "hours-layout with-bottom-bar" : "hours-layout"}>
      <Outlet />
      {showBar && (
        <BottomTabBar
          ariaLabel={t("tabs.label", { ns: "hours" })}
          tabs={tabs.map(({ key, to, icon }) => ({
            key,
            to,
            icon,
            label: t(`tabs.${key}`, { ns: "hours" }),
            // Las solicitudes de adelanto se aprueban en Nomina.
            badge: key === "payroll" ? alertCounts.advances : 0,
          }))}
        />
      )}
    </div>
  );
}
