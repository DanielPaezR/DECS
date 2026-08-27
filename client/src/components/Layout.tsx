import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { ChevronDown, ChevronUp, LogOut, Menu, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { useGeofenceCheck } from "../hooks/useGeofenceCheck";
import { isInventoryRole, isManagerRole, isTimeTrackingRole, isTopManagerRole } from "../types/auth";
import type { Feature } from "../types/permissions";
import { LanguageIconSwitcher } from "./LanguageIconSwitcher";
import { ThemeIconSwitcher } from "./ThemeIconSwitcher";

function navLinkClassName({ isActive }: { isActive: boolean }) {
  return isActive ? "active" : undefined;
}

export function Layout() {
  const { t } = useTranslation();
  const { user, permissions, logout } = useAuth();
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  // Colapsado por defecto cada vez que se abre el drawer (ver openDrawer) —
  // no debe "recordar" el estado expandido de una apertura anterior.
  const [isQuickSettingsOpen, setIsQuickSettingsOpen] = useState(false);

  useGeofenceCheck();

  function openDrawer() {
    setIsQuickSettingsOpen(false);
    setIsDrawerOpen(true);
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

      {user && isDrawerOpen && (
        <div className="drawer-overlay" role="presentation" onClick={closeDrawer}>
          <nav
            className="drawer-panel"
            aria-label={t("nav.menuLabel", { ns: "common" })}
            onClick={(event) => event.stopPropagation()}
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
              {/* Hub central de actividades + eventos para todos los roles —
                  arriba de todo para Trabajador de Campo, que aterriza aca
                  al entrar (ver HomeRedirect), reemplazo completo de la
                  antigua "Mis actividades". */}
              {(isManagerRole(user.role) || user.role === "TRABAJADOR_CAMPO") && (
                <NavLink to="/agenda" className={navLinkClassName}>
                  {t("nav.agenda", { ns: "common" })}
                </NavLink>
              )}
              {isTimeTrackingRole(user.role) && (
                <NavLink to="/my-hours" className={navLinkClassName}>
                  {t("nav.myHours", { ns: "common" })}
                </NavLink>
              )}
              {isTimeTrackingRole(user.role) && (
                <NavLink to="/my-emergencies" className={navLinkClassName}>
                  {t("nav.myEmergencies", { ns: "common" })}
                </NavLink>
              )}
              {user.role === "TRABAJADOR_CAMPO" && (
                <NavLink to="/my-tools" className={navLinkClassName}>
                  {t("nav.myTools", { ns: "common" })}
                </NavLink>
              )}
              {user.role === "TRABAJADOR_CAMPO" && (
                <NavLink to="/my-vehicle" className={navLinkClassName}>
                  {t("nav.myVehicle", { ns: "common" })}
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
              {isInventoryRole(user.role) && hasFeature("INVENTARIO") && (
                <NavLink to="/inventory" className={navLinkClassName}>
                  {t("nav.inventory", { ns: "common" })}
                </NavLink>
              )}
              {isInventoryRole(user.role) && hasFeature("INVENTARIO") && (
                <NavLink to="/material-requests" className={navLinkClassName}>
                  {t("nav.materialRequests", { ns: "common" })}
                </NavLink>
              )}
              {isInventoryRole(user.role) && hasFeature("INVENTARIO") && (
                <NavLink to="/tool-assignments" className={navLinkClassName}>
                  {t("nav.toolAssignments", { ns: "common" })}
                </NavLink>
              )}
              {isInventoryRole(user.role) && hasFeature("INVENTARIO") && (
                <NavLink to="/tool-incidents" className={navLinkClassName}>
                  {t("nav.toolIncidents", { ns: "common" })}
                </NavLink>
              )}
              {/* isManagerRole, no isInventoryRole: la flota queda fuera de
                  Mercaderista a proposito (ver vehicles.routes.ts). */}
              {isManagerRole(user.role) && hasFeature("INVENTARIO") && (
                <NavLink to="/vehicles" className={navLinkClassName}>
                  {t("nav.vehicles", { ns: "common" })}
                </NavLink>
              )}
              {isManagerRole(user.role) && hasFeature("INVENTARIO") && (
                <NavLink to="/vehicle-incidents" className={navLinkClassName}>
                  {t("nav.vehicleIncidents", { ns: "common" })}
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
              {isTopManagerRole(user.role) && hasFeature("USUARIOS") && (
                <NavLink to="/payroll" className={navLinkClassName}>
                  {t("nav.payroll", { ns: "common" })}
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
                    <img src={user.photoUrl} alt="" className="drawer-avatar" />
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
          </nav>
        </div>
      )}

      <main className="app-content">
        <Outlet />
        <footer className="app-footer">
          <span className="app-footer-name">{t("app.name", { ns: "common" })}</span>
          <span>{t("footer.address", { ns: "common" })}</span>
        </footer>
      </main>
    </div>
  );
}
