import { NavLink } from "react-router-dom";
import type { LucideIcon } from "lucide-react";

export interface BottomTab {
  key: string;
  to: string;
  icon: LucideIcon;
  label: string;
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
      {tabs.map(({ key, to, icon: Icon, label }) => (
        <NavLink key={key} to={to} className={({ isActive }) => (isActive ? "bottom-tab active" : "bottom-tab")}>
          <Icon size={22} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
