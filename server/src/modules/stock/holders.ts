import { Role } from "@prisma/client";

/** Quienes pueden tener inventario a su cargo (carpeta en "Tecnicos", recibir
 * entregas del Deposito, pasar y devolver material y herramientas): todos
 * menos el Mercaderista, que maneja el Deposito. El jefe y los supervisores
 * tambien tienen herramientas y salen a emergencias. */
export const INVENTORY_HOLDER_ROLES: Role[] = [Role.TRABAJADOR_CAMPO, Role.SUPERVISOR, Role.ADMINISTRADOR, Role.GERENTE];
