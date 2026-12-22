import { NavLink } from "react-router-dom";
import type { LucideIcon } from "lucide-react";

export interface BottomTab {
  key: string;
  to: string;
  icon: LucideIcon;
  label: string;
  /** Pendientes en esa pestaña: pone el puntico rojo encima del icono. */
  badge?: number;
}

interface BottomTabBarProps {
  tabs: BottomTab[];
  ariaLabel: string;
}

/** Barra de pestañas fija abajo (estilo app movil) para una seccion con
 * varias pantallas relacionadas -- reemplaza un item de menu hamburguesa por
 * cada una. Quien la use tambien le pone la clase "with-bottom-bar" a su
 * contenedor para que el contenido no quede tapado. */
export function BottomTabBar({ tabs, ariaLabel }: BottomTabBarProps) {
  return (
    <nav className="bottom-tabbar" aria-label={ariaLabel}>
      {tabs.map(({ key, to, icon: Icon, label, badge = 0 }) => (
        <NavLink key={key} to={to} className={({ isActive }) => (isActive ? "bottom-tab active" : "bottom-tab")}>
          <span className="bottom-tab__icon">
            <Icon size={22} aria-hidden="true" />
            {badge > 0 && (
              <span className="unread-badge" aria-label={String(badge)}>
                {badge > 9 ? "9+" : badge}
              </span>
            )}
          </span>
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
