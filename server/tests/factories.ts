import bcrypt from "bcryptjs";
import { Feature, InventoryItemType, Role } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { prisma } from "../src/config/prisma";

export const DEFAULT_PASSWORD = "TestPassword123!";
let userCounter = 0;

interface CreateUserOptions {
  name?: string;
  email?: string;
  role?: Role;
  password?: string;
  isActive?: boolean;
  hourlyRate?: number;
  overtimeHourlyRate?: number;
}

/** Crea un usuario directo via Prisma (mismo costo de bcrypt que auth.service.ts: 12). */
export async function createTestUser(options: CreateUserOptions = {}) {
  userCounter += 1;
  // Capturado ANTES del primer await: llamadas concurrentes (ej.
  // Promise.all de varios createTestUser/createAndLoginUser en un test de
  // carrera) incrementan userCounter de forma sincronica sin problema, pero
  // si se interpola la variable compartida directamente mas abajo (despues
  // del await de bcrypt.hash), todas podrian leer el mismo valor final --
  // duplicando el email y rompiendo con un unique constraint.
  const counter = userCounter;
  const password = options.password ?? DEFAULT_PASSWORD;
  const passwordHash = await bcrypt.hash(password, 12);

  const user = await prisma.user.create({
    data: {
      name: options.name ?? `Usuario de prueba ${counter}`,
      email: options.email ?? `test-user-${counter}@example.com`,
      passwordHash,
      role: options.role ?? Role.TRABAJADOR_CAMPO,
      isActive: options.isActive ?? true,
      hourlyRate: options.hourlyRate,
      overtimeHourlyRate: options.overtimeHourlyRate,
    },
  });

  return { user, password };
}

/** POST /api/auth/login real via supertest — devuelve accessToken + la cookie de refresh cruda. */
export async function loginAs(app: Application, email: string, password: string) {
  const response = await request(app).post("/api/auth/login").send({ email, password });
  if (response.status !== 200) {
    throw new Error(`loginAs(${email}) fallo con status ${response.status}: ${JSON.stringify(response.body)}`);
  }
  const setCookie = (response.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
  const refreshCookie = setCookie.find((c) => c.startsWith("refreshToken="));
  return {
    accessToken: response.body.accessToken as string,
    refreshCookie: refreshCookie ?? null,
    user: response.body.user,
  };
}

/**
 * Crea el usuario y hace login en un solo paso — el caso comun en tests de
 * integracion. "user" es la fila de Prisma completa (creada localmente, mas
 * rica que la respuesta publica del login), no la que devuelve el endpoint.
 */
export async function createAndLoginUser(app: Application, options: CreateUserOptions = {}) {
  const { user, password } = await createTestUser(options);
  const { user: _loginResponseUser, ...session } = await loginAs(app, user.email, password);
  return { user, ...session };
}

/** Override explicito de UserFeatureAccess — para simular que un GERENTE ya
 * le habilito una seccion a alguien (ej. FACTURAS a un SUPERVISOR, que por
 * default (ROLE_FEATURE_DEFAULTS) esta en false) sin pasar por la ruta HTTP. */
export async function grantFeature(userId: string, feature: Feature, grantedById: string) {
  await prisma.userFeatureAccess.upsert({
    where: { userId_feature: { userId, feature } },
    update: { granted: true, grantedById },
    create: { userId, feature, granted: true, grantedById },
  });
}

export function authHeader(accessToken: string): [string, string] {
  return ["Authorization", `Bearer ${accessToken}`];
}

interface CreateProjectOptions {
  name?: string;
  createdById: string;
}

export async function createTestProject(options: CreateProjectOptions) {
  return prisma.project.create({
    data: {
      name: options.name ?? `Proyecto de prueba ${Date.now()}`,
      createdById: options.createdById,
    },
  });
}

interface CreateActivityOptions {
  projectId: string;
  title?: string;
  assignedUserIds?: string[];
}

interface CreateInventoryItemOptions {
  name?: string;
  type?: InventoryItemType;
  unit?: string;
  stockQuantity?: number;
}

export async function createInventoryItem(options: CreateInventoryItemOptions = {}) {
  const type = options.type ?? InventoryItemType.HERRAMIENTA;
  return prisma.inventoryItem.create({
    data: {
      name: options.name ?? `Item de prueba ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      unit: options.unit ?? "unidad",
      // Una herramienta se entrega por unidades del Deposito: por defecto hay 1.
      stockQuantity: options.stockQuantity ?? (type === InventoryItemType.HERRAMIENTA ? 1 : 0),
    },
  });
}

export async function createTestActivity(options: CreateActivityOptions) {
  return prisma.activity.create({
    data: {
      projectId: options.projectId,
      title: options.title ?? `Actividad de prueba ${Date.now()}`,
      assignments: options.assignedUserIds
        ? { create: options.assignedUserIds.map((userId) => ({ userId })) }
        : undefined,
    },
  });
}
