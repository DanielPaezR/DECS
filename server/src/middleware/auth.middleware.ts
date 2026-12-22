import type { NextFunction, Request, Response } from "express";
import { Role } from "@prisma/client";
import { ApiError } from "../utils/ApiError";
import { ErrorCode } from "../utils/errorCodes";
import { verifyAccessToken } from "../utils/jwt";
import { isUserActive } from "../utils/userActivity";
import { supervisorHasInventory } from "../modules/permissions/permissions.service";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: {
        id: string;
        role: Role;
        /** Supervisor con "Inventario" en Permisos: gestiona el inventario. */
        inventoryAccess?: boolean;
      };
    }
  }
}

/** Verifica el access token (Bearer) y adjunta req.user. */
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;

  if (!header?.startsWith("Bearer ")) {
    throw ApiError.unauthorized(ErrorCode.MISSING_TOKEN, "Falta el token de autenticación");
  }

  const token = header.slice("Bearer ".length);

  let payload: ReturnType<typeof verifyAccessToken>;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw ApiError.unauthorized(ErrorCode.INVALID_TOKEN, "Token inválido o expirado");
  }

  // Cuenta desactivada: el token deja de servir aunque no haya vencido.
  isUserActive(payload.sub)
    .then(async (active) => {
      if (!active) {
        throw ApiError.unauthorized(ErrorCode.INVALID_SESSION, "Sesión inválida, vuelva a iniciar sesión");
      }
      const inventoryAccess = payload.role === Role.SUPERVISOR ? await supervisorHasInventory(payload.sub) : undefined;
      req.user = { id: payload.sub, role: payload.role, ...(inventoryAccess ? { inventoryAccess } : {}) };
      next();
    })
    .catch(next);
}

/** Restringe el acceso a los roles indicados. Debe usarse después de authenticate. */
export function authorize(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw ApiError.unauthorized();
    }

    if (!roles.includes(req.user.role)) {
      throw ApiError.forbidden();
    }

    next();
  };
}

/**
 * Gestión de inventario (herramientas/materiales) — separado a propósito de
 * MANAGERS/isManagerRole: ADMINISTRADOR/GERENTE/SUPERVISOR gestionan
 * proyectos, MERCADERISTA gestiona inventario; ADMINISTRADOR/GERENTE tienen
 * acceso de escritura ademas por su rol de autoridad general (mismo patron
 * que evidencias/facturas), SUPERVISOR no. SUPERVISOR y TRABAJADOR_CAMPO
 * igual pueden LEER el catálogo (para saber qué existe al pedir materiales)
 * — eso se gatea aparte con authenticate a secas, sin este guard.
 */
export const INVENTORY_ROLES: Role[] = [Role.MERCADERISTA, Role.ADMINISTRADOR, Role.GERENTE];

export function isInventoryRole(role: Role): boolean {
  return INVENTORY_ROLES.includes(role);
}

/** Gestiona el inventario: los INVENTORY_ROLES, o un Supervisor al que le
 * dieron "Inventario" en Permisos (ver authenticate). */
export function hasInventoryAccess(user: { role: Role; inventoryAccess?: boolean }): boolean {
  return isInventoryRole(user.role) || user.inventoryAccess === true;
}

/** Como authorize(...INVENTORY_ROLES), contando al Supervisor con "Inventario". */
export function authorizeInventory(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    throw ApiError.unauthorized();
  }
  if (!hasInventoryAccess(req.user)) {
    throw ApiError.forbidden();
  }
  next();
}
