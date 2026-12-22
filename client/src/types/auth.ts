import type { FeaturePermissions } from "./permissions";
// GERENTE es el rol mas nuevo: por encima de todos, mismo acceso que
// ADMINISTRADOR (antiguo JEFE, mismo valor en la base de datos via @map en
// el schema de Prisma) en todo lo existente, mas gestion de permisos.
export const ROLES = ["GERENTE", "ADMINISTRADOR", "SUPERVISOR", "TRABAJADOR_CAMPO", "MERCADERISTA"] as const;
export type UserRole = (typeof ROLES)[number];

/** ADMINISTRADOR, GERENTE y SUPERVISOR comparten los mismos permisos de gestión en casi toda la app. */
export function isManagerRole(role: UserRole): boolean {
  return role === "ADMINISTRADOR" || role === "GERENTE" || role === "SUPERVISOR";
}

/** Acceso equivalente al antiguo "solo JEFE": ahora ADMINISTRADOR y GERENTE
 * (mismo acceso que ADMINISTRADOR en todo lo existente, por diseño de la
 * reestructuración de roles). Para lo que YA no comparte con Supervisor
 * (borrar proyectos/usuarios/clientes, gestión de usuarios, dinero, etc). */
export function isTopManagerRole(role: UserRole): boolean {
  return role === "ADMINISTRADOR" || role === "GERENTE";
}

/** Administra inventario — separado de isManagerRole a propósito, mismo
 * criterio que INVENTORY_ROLES en el backend (auth.middleware.ts). */
export function isInventoryRole(role: UserRole): boolean {
  return role === "MERCADERISTA" || role === "ADMINISTRADOR" || role === "GERENTE";
}

/** Gestiona el inventario: los roles de inventario, o un Supervisor al que le
 * dieron "Inventario" en Permisos (mismo criterio que hasInventoryAccess en el
 * backend). Para el Supervisor espera a que carguen los permisos. */
export function canManageInventory(role: UserRole, permissions: FeaturePermissions | null): boolean {
  return isInventoryRole(role) || (role === "SUPERVISOR" && permissions?.INVENTARIO === true);
}

/** Puede marcar ENTRADA/SALIDA (ver /time-entries): Trabajador de Campo y
 * Supervisor, nunca Administrador ni Gerente. El backend ya lo permite para
 * cualquier autenticado — esto es solo la condicion de UI (pestaña "Horas",
 * geocerca de referencia, etc). Explicito en vez de negar contra
 * Administrador/Gerente a propósito: una negacion sobre roles incluiria por
 * descarte cualquier rol nuevo que se agregue despues, sin que nadie decida
 * realmente si debería marcar horario. */
export function isTimeTrackingRole(role: UserRole): boolean {
  return role === "TRABAJADOR_CAMPO" || role === "SUPERVISOR";
}

/** Puede marcar ENTRADA/SALIDA (reloj de marcación, pestaña "Horas") — todos
 * los roles EXCEPTO Gerente. Predicado separado de isTimeTrackingRole a
 * propósito: esa función también controla "Mis emergencias" (el backend solo
 * permite asignar emergencias a Trabajador de Campo), y ampliarla habría
 * expuesto esa pestaña — siempre vacía para el resto — a Administrador/
 * Mercaderista, el mismo problema que ya tiene Supervisor hoy. Negación (en
 * vez de una lista explícita como isTimeTrackingRole) a propósito: la regla
 * de negocio es "todos menos Gerente", así que un rol nuevo que se agregue
 * después debería poder marcar por default, no quedar afuera por descarte.
 */
export function canPunchTimeClock(role: UserRole): boolean {
  return role !== "GERENTE";
}

export const LOCALES = ["ES", "EN", "PAP"] as const;
export type UserLocale = (typeof LOCALES)[number];

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phone: string | null;
  // Serializado por Prisma/Express como string decimal (ej. "18.5"), no number.
  hourlyRate: string | null;
  overtimeHourlyRate: string | null;
  isActive: boolean;
  locale: UserLocale;
  photoUrl: string | null;
  // Si maneja herramientas/material (tiene carpeta en Inventario > Tecnicos).
  hasInventoryFolder?: boolean;
  inventoryEmoji?: string | null;
  specialties: string[];
  createdAt: string;
}

/** Puede tener inventario a su cargo (carpeta, Mi vehiculo, recibir y pasar
 * material/herramientas): todos menos el Mercaderista (maneja el Deposito). */
export function isInventoryHolderRole(role: UserRole): boolean {
  return role === "TRABAJADOR_CAMPO" || role === "SUPERVISOR" || role === "ADMINISTRADOR" || role === "GERENTE";
}
