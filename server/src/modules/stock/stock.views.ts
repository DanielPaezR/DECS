import { Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { itemSummarySelect } from "./stock.service";
import { INVENTORY_HOLDER_ROLES } from "./holders";

// Quienes aparecen en la carpeta "Tecnicos".
const TECHNICIAN_ROLES: Role[] = INVENTORY_HOLDER_ROLES;

const vehicleSummarySelect = { id: true, plate: true, brand: true, model: true } as const;

/** Carpeta "Tecnicos": cada tecnico con cuanto tiene a su cargo. Los dados de
 * baja solo aparecen mientras todavia tengan algo a su nombre (herramientas o
 * material), para que lo pendiente no desaparezca de vista junto con ellos. */
export async function listTechnicians() {
  const users = await prisma.user.findMany({
    where: {
      role: { in: TECHNICIAN_ROLES },
      OR: [
        // Activo y con carpeta (no todos manejan herramientas ni material).
        { isActive: true, hasInventoryFolder: true },
        // O con algo a su nombre aunque ya no deba tener carpeta / este dado de baja.
        { toolAssignments: { some: { returnedAt: null } } },
        { materialStocks: { some: { quantity: { gt: 0 } } } },
      ],
    },
    select: { id: true, name: true, photoUrl: true, inventoryEmoji: true, role: true, isActive: true },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
  const userIds = users.map((user) => user.id);

  const [tools, materials, vehicles] = await Promise.all([
    prisma.toolAssignment.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds }, returnedAt: null },
      _count: { _all: true },
    }),
    prisma.userMaterialStock.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds }, quantity: { gt: 0 } },
      _count: { _all: true },
    }),
    prisma.vehicle.findMany({
      where: { assignedToId: { in: userIds } },
      select: {
        assignedToId: true,
        _count: { select: { materialStocks: { where: { quantity: { gt: 0 } } } } },
      },
    }),
  ]);

  const toolsByUser = new Map(tools.map((row) => [row.userId, row._count._all]));
  const materialsByUser = new Map(materials.map((row) => [row.userId, row._count._all]));
  const vanByUser = new Map<string, number>();
  for (const vehicle of vehicles) {
    if (vehicle.assignedToId) {
      vanByUser.set(vehicle.assignedToId, (vanByUser.get(vehicle.assignedToId) ?? 0) + vehicle._count.materialStocks);
    }
  }

  return users.map((user) => ({
    ...user,
    toolCount: toolsByUser.get(user.id) ?? 0,
    materialCount: materialsByUser.get(user.id) ?? 0,
    vanMaterialCount: vanByUser.get(user.id) ?? 0,
  }));
}

/** Todo lo que tiene un tecnico: herramientas, materiales a su nombre, y por
 * separado lo que hay en su(s) Ban, mas sus entregas y lo que uso en proyectos. */
export async function getTechnicianDetail(userId: string) {
  const user = await prisma.user.findFirst({
    where: { id: userId, role: { in: TECHNICIAN_ROLES } },
    select: { id: true, name: true, photoUrl: true, inventoryEmoji: true, role: true, isActive: true },
  });
  if (!user) {
    throw ApiError.notFound(ErrorCode.USER_NOT_FOUND, "Técnico no encontrado");
  }

  const [tools, materials, vehicles, deliveries, usages] = await Promise.all([
    prisma.toolAssignment.findMany({
      where: { userId, returnedAt: null },
      include: { item: { select: itemSummarySelect } },
      orderBy: { assignedAt: "desc" },
    }),
    prisma.userMaterialStock.findMany({
      where: { userId, quantity: { gt: 0 } },
      include: { item: { select: itemSummarySelect } },
      orderBy: { item: { name: "asc" } },
    }),
    prisma.vehicle.findMany({
      where: { assignedToId: userId },
      select: {
        ...vehicleSummarySelect,
        materialStocks: {
          where: { quantity: { gt: 0 } },
          include: { item: { select: itemSummarySelect } },
          orderBy: { item: { name: "asc" } },
        },
        toolAssignments: {
          where: { returnedAt: null },
          include: { item: { select: itemSummarySelect } },
        },
      },
      orderBy: { plate: "asc" },
    }),
    prisma.materialDelivery.findMany({
      where: { toUserId: userId },
      include: {
        item: { select: itemSummarySelect },
        deliveredBy: { select: { id: true, name: true } },
        toUser: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.materialUsage.findMany({
      where: { usedById: userId },
      include: {
        item: { select: itemSummarySelect },
        project: { select: { id: true, name: true } },
        activity: { select: { id: true, title: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return {
    user,
    tools,
    materials,
    vehicles: vehicles.map(({ materialStocks, toolAssignments, ...vehicle }) => ({
      ...vehicle,
      materials: materialStocks,
      tools: toolAssignments,
    })),
    deliveries,
    usages,
  };
}

function lineCost(quantity: number, unitPrice: unknown): number {
  return unitPrice == null ? 0 : quantity * Number(unitPrice);
}

/** Carpeta "Proyectos": cada proyecto con cuanto material se le ha cargado. */
export async function listProjectsWithUsage() {
  const [projects, usages] = await Promise.all([
    prisma.project.findMany({
      select: { id: true, name: true, status: true },
      orderBy: { name: "asc" },
    }),
    prisma.materialUsage.findMany({ select: { projectId: true, quantity: true, unitPrice: true } }),
  ]);

  const byProject = new Map<string, { lineCount: number; totalCost: number }>();
  for (const usage of usages) {
    const entry = byProject.get(usage.projectId) ?? { lineCount: 0, totalCost: 0 };
    entry.lineCount += 1;
    entry.totalCost += lineCost(usage.quantity, usage.unitPrice);
    byProject.set(usage.projectId, entry);
  }

  return projects.map((project) => ({
    ...project,
    lineCount: byProject.get(project.id)?.lineCount ?? 0,
    totalCost: byProject.get(project.id)?.totalCost ?? 0,
  }));
}

export async function getProjectUsageDetail(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, status: true },
  });
  if (!project) {
    throw ApiError.notFound(ErrorCode.PROJECT_NOT_FOUND, "Proyecto no encontrado");
  }

  const usages = await prisma.materialUsage.findMany({
    where: { projectId },
    include: {
      item: { select: itemSummarySelect },
      usedBy: { select: { id: true, name: true } },
      editedBy: { select: { id: true, name: true } },
      activity: { select: { id: true, title: true } },
      vehicle: { select: { id: true, plate: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const totals = new Map<string, { item: (typeof usages)[number]["item"]; quantity: number; cost: number }>();
  for (const usage of usages) {
    const entry = totals.get(usage.itemId) ?? { item: usage.item, quantity: 0, cost: 0 };
    entry.quantity += usage.quantity;
    entry.cost += lineCost(usage.quantity, usage.unitPrice);
    totals.set(usage.itemId, entry);
  }

  return {
    project,
    usages,
    totals: [...totals.values()].sort((a, b) => a.item.name.localeCompare(b.item.name)),
    totalCost: [...totals.values()].reduce((sum, entry) => sum + entry.cost, 0),
  };
}
