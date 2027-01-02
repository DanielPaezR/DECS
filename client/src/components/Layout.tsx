import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ChevronUp, LogOut, Menu, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { useGeofenceCheck } from "../hooks/useGeofenceCheck";
import { useMyUnresolvedEmergencies } from "../hooks/useMyUnresolvedEmergencies";
import { useNavAlerts } from "../hooks/useNavAlerts";
import { NavAlertsContext } from "../context/NavAlertsContext";
import { useRevealOpenedPanels } from "../hooks/useRevealOpenedPanels";
import { flushEvidenceQueue } from "../offline/evidenceQueue";
import { getHoursTabs, isHoursPath } from "../utils/hoursTabs";
import { isManagerRole, isTimeTrackingRole, isTopManagerRole, isInventoryHolderRole, canManageInventory } from "../types/auth";
import type { Feature } from "../types/permissions";
import { FloatingChatBubble } from "./FloatingChatBubble";
import { LanguageIconSwitcher } from "./LanguageIconSwitcher";
import { NotificationPrompt } from "./NotificationPrompt";
import { OfflineBanner } from "./OfflineBanner";
import { ThemeIconSwitcher } from "./ThemeIconSwitcher";
import { avatarUrl } from "../utils/cloudinaryUrl";

/** Numerito rojo estilo WhatsApp al lado de un item del menu. */
function NavCount({ count }: { count: number }) {
  if (count <= 0) {
    return null;
  }
  return (
    <span className="unread-badge unread-badge--inline" aria-label={String(count)}>
      {count > 9 ? "9+" : count}
    </span>
  );
}

function navLinkClassName({ isActive }: { isActive: boolean }) {
  return isActive ? "active" : undefined;
}

export function Layout() {
  const { t } = useTranslation();
  const { user, permissions, logout } = useAuth();
  const location = useLocation();
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  useRevealOpenedPanels();
  // Colapsado por defecto cada vez que se abre el drawer (ver openDrawer) —
  // no debe "recordar" el estado expandido de una apertura anterior.
  const [isQuickSettingsOpen, setIsQuickSettingsOpen] = useState(false);

  useGeofenceCheck();

  const { counts: alertCounts, total: alertTotal, refresh: refreshAlerts } = useNavAlerts(Boolean(user));

  // Cola offline de evidencias (ver offline/evidenceQueue.ts): Layout es el
  // unico componente montado en TODA la app autenticada (como
  // useGeofenceCheck arriba), asi que es el lugar natural para reintentar
  // apenas vuelve la señal, sin importar en que pantalla este el trabajador
  // — no hace falta que vuelva justo a la actividad donde quedo la foto
  // pendiente. El listener de "message" reacciona al aviso que manda el
  // service worker cuando dispara Background Sync (ver sw.ts) — solo un
  // empujon extra donde el navegador lo soporta, el evento "online" ya
  // cubre el caso general por su cuenta.
  useEffect(() => {
    void flushEvidenceQueue();
    window.addEventListener("online", flushEvidenceQueue);
    // Al volver a la app (estaba en otra app o con la pantalla apagada) se
    // retoma lo que haya quedado a medio subir.
    function handleVisible() {
      if (document.visibilityState === "visible") {
        void flushEvidenceQueue();
      }
    }
    document.addEventListener("visibilitychange", handleVisible);

    function handleServiceWorkerMessage(event: MessageEvent) {
      if ((event.data as { type?: string } | undefined)?.type === "flush-evidence-queue") {
        void flushEvidenceQueue();
      }
    }
    navigator.serviceWorker?.addEventListener("message", handleServiceWorkerMessage);

    return () => {
      window.removeEventListener("online", flushEvidenceQueue);
      document.removeEventListener("visibilitychange", handleVisible);
      navigator.serviceWorker?.removeEventListener("message", handleServiceWorkerMessage);
    };
  }, []);

  // Solo TRABAJADOR_CAMPO puede quedar asignado a una emergencia (ver
  // USER_NOT_FIELD_WORKER en emergencies.service.ts) — para Supervisor
  // (que tambien ve el link "Mis emergencias", isTimeTrackingRole) no tiene
  // sentido pedir /emergencies/mine, siempre va a estar vacio.
  const { unresolvedEmergencies, refresh: refreshUnresolvedEmergencies } = useMyUnresolvedEmergencies(
    user?.role === "TRABAJADOR_CAMPO",
  );

  function openDrawer() {
    setIsQuickSettingsOpen(false);
    setIsDrawerOpen(true);
    // Refresco al abrir el menu (no hay polling en la app): asi el contador
    // no queda pegado al valor de cuando se cargo la pagina si paso un rato.
    refreshUnresolvedEmergencies();
    refreshAlerts();
  }

  function closeDrawer() {
    setIsDrawerOpen(false);
  }

  // null (todavia no cargo, o fallo la carga) nunca oculta nada — solo
  // ocultamos una seccion cuando SABEMOS que esta desactivada para este
  // usuario (ver AuthContext.tsx). No aplica a TRABAJADOR_CAMPO: esta capa
  // de permisos no lo gatea nunca (ver requireFeature.middleware.ts en el
  // backend), asi que sus links no llaman a esta funcion.
  function hasFeature(feature: Feature): boolean {
    return permissions === null || permissions[feature];
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-start">
          {user && (
            <button
              type="button"
              className="hamburger-button"
              onClick={openDrawer}
              aria-label={t("nav.openMenu", { ns: "common" })}
            >
              <Menu size={22} aria-hidden="true" />
              {alertTotal > 0 && <span className="unread-badge hamburger-dot" aria-hidden="true" />}
            </button>
          )}
          <div className="brand">
            <img
              src="/logo-header-transparent.png"
              alt={t("app.name", { ns: "common" })}
              className="brand-logo-img"
            />
          </div>
        </div>
      </header>

      {user && <OfflineBanner userId={user.id} />}
      {user && <NotificationPrompt />}

      <AnimatePresence>
        {user && isDrawerOpen && (
        <motion.div
          className="drawer-overlay"
          role="presentation"
          onClick={closeDrawer}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          <motion.nav
            className="drawer-panel"
            aria-label={t("nav.menuLabel", { ns: "common" })}
            onClick={(event) => event.stopPropagation()}
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            exit={{ x: "-100%" }}
            transition={{ type: "tween", duration: 0.22, ease: "easeOut" }}
          >
            <div className="drawer-header">
              <span className="app-name">{t("app.name", { ns: "common" })}</span>
              <button type="button" onClick={closeDrawer} aria-label={t("actions.close", { ns: "common" })}>
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="drawer-links" onClick={closeDrawer}>
              {isManagerRole(user.role) && (
                <NavLink to="/dashboard" className={navLinkClassName}>
                  {t("nav.dashboard", { ns: "common" })}
                </NavLink>
              )}
              {/* Pantalla de aterrizaje del Trabajador de Campo (ver
                  HomeRedirect) -- marcar entrada + actividades del dia,
                  separada de Agenda (el calendario completo, mas abajo). */}
              {user.role === "TRABAJADOR_CAMPO" && (
                <NavLink to="/hoy" className={navLinkClassName}>
                  {t("nav.today", { ns: "common" })}
                </NavLink>
              )}
              {/* Hub central de actividades + eventos para todos los roles —
                  reemplazo completo de la antigua "Mis actividades". */}
              {(isManagerRole(user.role) || user.role === "TRABAJADOR_CAMPO") && (
                <NavLink to="/agenda" className={navLinkClassName}>
                  {t("nav.agenda", { ns: "common" })}
                </NavLink>
              )}
              {/* Un solo item "Horas" para toda la seccion (mis horas, equipo hoy,
                  nomina, Excel, deducciones): las pestañas viven en una barra
                  inferior dentro de la seccion (ver HoursLayout). */}
              {getHoursTabs(user.role, hasFeature("USUARIOS")).length > 0 && (
                <NavLink
                  to="/hours"
                  className={() => (isHoursPath(location.pathname) ? "active" : undefined)}
                >
                  {t("nav.myHours", { ns: "common" })}
                  <NavCount count={alertCounts.advances} />
                </NavLink>
              )}
              {isTimeTrackingRole(user.role) && (
                <NavLink to="/my-emergencies" className={navLinkClassName}>
                  {t("nav.myEmergencies", { ns: "common" })}
                  {unresolvedEmergencies.length > 0 && (
                    <span
                      className="unread-badge unread-badge--inline"
                      aria-label={t("nav.unresolvedEmergenciesCount", {
                        ns: "common",
                        count: unresolvedEmergencies.length,
                      })}
                    >
                      {unresolvedEmergencies.length > 9 ? "9+" : unresolvedEmergencies.length}
                    </span>
                  )}
                </NavLink>
              )}
              {isInventoryHolderRole(user.role) && (
                <NavLink to="/my-vehicle" className={navLinkClassName}>
                  {t("nav.myVehicle", { ns: "common" })}
                  <NavCount count={alertCounts.toAccept} />
                </NavLink>
              )}
              {user.role === "TRABAJADOR_CAMPO" && (
                <NavLink to="/request-materials" className={navLinkClassName}>
                  {t("nav.requestMaterials", { ns: "common" })}
                </NavLink>
              )}
              {(user.role === "TRABAJADOR_CAMPO" || hasFeature("PROYECTOS")) && (
                <NavLink to="/projects" className={navLinkClassName}>
                  {t("nav.projects", { ns: "common" })}
                </NavLink>
              )}
              {isManagerRole(user.role) && hasFeature("CLIENTES") && (
                <NavLink to="/clients" className={navLinkClassName}>
                  {t("nav.clients", { ns: "common" })}
                </NavLink>
              )}
              {isManagerRole(user.role) && hasFeature("EVIDENCIAS") && (
                <NavLink to="/evidences" className={navLinkClassName}>
                  {t("nav.evidences", { ns: "common" })}
                  <NavCount count={alertCounts.evidences} />
                </NavLink>
              )}
              {isTopManagerRole(user.role) && (
                <NavLink to="/work-log" className={navLinkClassName}>
                  {t("nav.workLog", { ns: "common" })}
                </NavLink>
              )}
              {isManagerRole(user.role) && hasFeature("EMERGENCIAS") && (
                <NavLink to="/emergencies" className={navLinkClassName}>
                  {t("nav.emergencies", { ns: "common" })}
                </NavLink>
              )}
              {isManagerRole(user.role) && hasFeature("USUARIOS") && (
                <NavLink to="/team-map" className={navLinkClassName}>
                  {t("nav.teamMap", { ns: "common" })}
                </NavLink>
              )}
              {canManageInventory(user.role, permissions) && hasFeature("INVENTARIO") && (
                <NavLink to="/inventory" className={navLinkClassName}>
                  {t("nav.inventory", { ns: "common" })}
                  <NavCount count={alertCounts.depositReturns} />
                </NavLink>
              )}
              {canManageInventory(user.role, permissions) && hasFeature("INVENTARIO") && (
                <NavLink to="/material-requests" className={navLinkClassName}>
                  {t("nav.materialRequests", { ns: "common" })}
                  <NavCount count={alertCounts.materialRequests} />
                </NavLink>
              )}
              {canManageInventory(user.role, permissions) && hasFeature("INVENTARIO") && (
                <NavLink to="/fuel-requests" className={navLinkClassName}>
                  {t("nav.fuelRequests", { ns: "common" })}
                  <NavCount count={alertCounts.fuelRequests} />
                </NavLink>
              )}
              {canManageInventory(user.role, permissions) && hasFeature("INVENTARIO") && (
                <NavLink to="/tool-assignments" className={navLinkClassName}>
                  {t("nav.toolAssignments", { ns: "common" })}
                </NavLink>
              )}
              {canManageInventory(user.role, permissions) && hasFeature("INVENTARIO") && (
                <NavLink to="/tool-incidents" className={navLinkClassName}>
                  {t("nav.toolIncidents", { ns: "common" })}
                  <NavCount count={alertCounts.toolIncidents} />
                </NavLink>
              )}
              {/* isManagerRole, no isInventoryRole: la flota queda fuera de
                  Mercaderista a proposito (ver vehicles.routes.ts). */}
              {/* Supervisor: la flota no depende de "Inventario" (eso es gestionar el Deposito). */}
              {isManagerRole(user.role) && (user.role === "SUPERVISOR" || hasFeature("INVENTARIO")) && (
                <NavLink to="/vehicles" className={navLinkClassName}>
                  {t("nav.vehicles", { ns: "common" })}
                </NavLink>
              )}
              {isManagerRole(user.role) && (user.role === "SUPERVISOR" || hasFeature("INVENTARIO")) && (
                <NavLink to="/vehicle-incidents" className={navLinkClassName}>
                  {t("nav.vehicleIncidents", { ns: "common" })}
                  <NavCount count={alertCounts.vehicleIncidents} />
                </NavLink>
              )}
              {isTopManagerRole(user.role) && hasFeature("FACTURAS") && (
                <NavLink to="/invoices" className={navLinkClassName}>
                  {t("nav.invoices", { ns: "common" })}
                </NavLink>
              )}
              {isTopManagerRole(user.role) && hasFeature("REPORTES") && (
                <NavLink to="/reports/performance" className={navLinkClassName}>
                  {t("nav.reports", { ns: "common" })}
                </NavLink>
              )}
              {isTopManagerRole(user.role) && hasFeature("USUARIOS") && (
                <NavLink to="/users" className={navLinkClassName}>
                  {t("nav.users", { ns: "common" })}
                </NavLink>
              )}
              {/* Sin hasFeature a proposito: combina datos de sueldo y de cliente,
                  no encaja en ninguna Feature individual (ver financial-history.routes.ts). */}
              {isTopManagerRole(user.role) && (
                <NavLink to="/financial-history" className={navLinkClassName}>
                  {t("nav.financialHistory", { ns: "common" })}
                </NavLink>
              )}
              {isTopManagerRole(user.role) && (
                <NavLink to="/settings" className={navLinkClassName}>
                  {t("nav.settings", { ns: "common" })}
                </NavLink>
              )}
              {user.role === "GERENTE" && (
                <NavLink to="/permissions" className={navLinkClassName}>
                  {t("nav.permissions", { ns: "common" })}
                </NavLink>
              )}
            </div>

            <div className="drawer-footer">
              <div className="drawer-profile-row">
                <NavLink to="/profile" className="drawer-profile-link" onClick={closeDrawer}>
                  {user.photoUrl ? (
                    <img src={avatarUrl(user.photoUrl)} alt="" className="drawer-avatar" loading="lazy" />
                  ) : (
                    <span className="drawer-avatar drawer-avatar--placeholder">{user.name.charAt(0).toUpperCase()}</span>
                  )}
                  <span className="drawer-profile-info">
                    <span className="drawer-profile-name">{user.name}</span>
                    <span className="drawer-profile-role">{t(`roles.${user.role}`, { ns: "common" })}</span>
                  </span>
                </NavLink>
                <button
                  type="button"
                  className="drawer-quick-settings-toggle"
                  onClick={() => setIsQuickSettingsOpen((current) => !current)}
                  aria-expanded={isQuickSettingsOpen}
                  aria-label={t("nav.toggleQuickSettings", { ns: "common" })}
                >
                  {isQuickSettingsOpen ? (
                    <ChevronUp size={18} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={18} aria-hidden="true" />
                  )}
                </button>
              </div>

              {isQuickSettingsOpen && (
                <div className="drawer-footer-actions">
                  <LanguageIconSwitcher />
                  <ThemeIconSwitcher />
                  <button type="button" className="drawer-logout-button" onClick={() => void logout()}>
                    <LogOut size={18} aria-hidden="true" />
                    <span>{t("actions.logout", { ns: "common" })}</span>
                  </button>
                </div>
              )}
            </div>
          </motion.nav>
        </motion.div>
        )}
      </AnimatePresence>

      <main className="app-content">
        <motion.div
          key={location.pathname}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.15 }}
        >
          <NavAlertsContext.Provider value={alertCounts}>
            <Outlet />
          </NavAlertsContext.Provider>
        </motion.div>
        {/* Datos de la empresa solo en el perfil: en cada pantalla de trabajo
            era ruido de pagina web. */}
        {location.pathname === "/profile" && (
          <footer className="app-footer">
            <span className="app-footer-name">{t("app.name", { ns: "common" })}</span>
            <span>{t("footer.address", { ns: "common" })}</span>
          </footer>
        )}
      </main>

      <FloatingChatBubble />
    </div>
  );
}
