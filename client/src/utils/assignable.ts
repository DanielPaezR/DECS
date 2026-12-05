import type { User } from "../types/auth";

/** Personas a las que se les puede asignar una actividad: cualquiera activo
 * (tecnicos primero, despues supervisor, jefe, administracion...). */
export function sortAssignable(users: User[]): User[] {
  return users
    .filter((user) => user.isActive)
    .sort((a, b) => {
      const aTech = a.role === "TRABAJADOR_CAMPO" ? 0 : 1;
      const bTech = b.role === "TRABAJADOR_CAMPO" ? 0 : 1;
      return aTech - bTech || a.name.localeCompare(b.name);
    });
}
