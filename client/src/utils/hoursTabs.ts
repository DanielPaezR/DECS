import { CalendarDays, Clock, FileSpreadsheet, HandCoins, Percent, Users, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { canPunchTimeClock, isManagerRole, isTopManagerRole } from "../types/auth";
import type { UserRole } from "../types/auth";

export type HoursTabKey = "myHours" | "team" | "timesheets" | "advances" | "payroll" | "export" | "deductions";

export interface HoursTab {
  key: HoursTabKey;
  to: string;
  icon: LucideIcon;
}

/** Pestañas de la seccion "Horas" segun rol -- el orden es el de la barra
 * inferior, y la primera es el destino de /hours. hasUsersFeature: Nomina/
 * Excel/Deducciones viven bajo la Feature USUARIOS en el backend (ver
 * payroll.routes.ts), asi que se ocultan igual que antes el link "Liquidaciones"
 * del menu cuando el Gerente se la desactivo a un Administrador. */
export function getHoursTabs(role: UserRole, hasUsersFeature: boolean): HoursTab[] {
  const tabs: HoursTab[] = [];
  if (canPunchTimeClock(role)) {
    tabs.push({ key: "myHours", to: "/my-hours", icon: Clock });
  }
  // Quienes cobran por horas pueden ver sus adelantos/descuentos y pedir un adelanto
  // (ver advances.routes.ts en el servidor).
  if (role === "TRABAJADOR_CAMPO" || role === "MERCADERISTA" || role === "SUPERVISOR") {
    tabs.push({ key: "advances", to: "/hours/advances", icon: HandCoins });
  }
  if (isManagerRole(role)) {
    tabs.push({ key: "team", to: "/hours/team", icon: Users });
  }
  // Hoja semanal (ver/editar marcaciones de cada trabajador): solo Administrador/Gerente.
  if (isTopManagerRole(role)) {
    tabs.push({ key: "timesheets", to: "/hours/timesheets", icon: CalendarDays });
  }
  if (isTopManagerRole(role) && hasUsersFeature) {
    tabs.push(
      { key: "payroll", to: "/payroll", icon: Wallet },
      { key: "export", to: "/hours/export", icon: FileSpreadsheet },
      { key: "deductions", to: "/hours/deductions", icon: Percent },
    );
  }
  return tabs;
}

const HOURS_SECTION_PREFIXES = ["/my-hours", "/hours", "/payroll"];

export function isHoursPath(pathname: string): boolean {
  return HOURS_SECTION_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
