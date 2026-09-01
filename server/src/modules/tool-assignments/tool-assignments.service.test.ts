import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { prisma } from "../../config/prisma";
import { createTestUser } from "../../../tests/factories";
import { createToolAssignment } from "./tool-assignments.service";

async function createTool(name = "Taladro") {
  return prisma.inventoryItem.create({
    data: { name, type: InventoryItemType.HERRAMIENTA, unit: "unidad" },
  });
}

describe("tool-assignments — una herramienta no puede quedar asignada a dos trabajadores a la vez", () => {
  it("rechaza asignar un item que ya tiene una asignacion activa (sin devolver) a otro trabajador", async () => {
    const tool = await createTool();
    const { user: workerA } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    await createToolAssignment({ itemId: tool.id, userId: workerA.id });

    await expect(createToolAssignment({ itemId: tool.id, userId: workerB.id })).rejects.toMatchObject({
      statusCode: 409,
      errorCode: "TOOL_ALREADY_ASSIGNED",
    });

    const activeCount = await prisma.toolAssignment.count({ where: { itemId: tool.id, returnedAt: null } });
    expect(activeCount).toBe(1);
  });

  it("permite reasignar el item a otro trabajador una vez que la asignacion anterior fue devuelta", async () => {
    const tool = await createTool();
    const { user: workerA } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const first = await createToolAssignment({ itemId: tool.id, userId: workerA.id });
    await prisma.toolAssignment.update({ where: { id: first.id }, data: { returnedAt: new Date() } });

    const second = await createToolAssignment({ itemId: tool.id, userId: workerB.id });
    expect(second.userId).toBe(workerB.id);
  });

  it("un mismo trabajador puede tener varias herramientas distintas asignadas a la vez (sin limite)", async () => {
    const toolA = await createTool("Taladro");
    const toolB = await createTool("Sierra");
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    await createToolAssignment({ itemId: toolA.id, userId: worker.id });
    await createToolAssignment({ itemId: toolB.id, userId: worker.id });

    const activeCount = await prisma.toolAssignment.count({ where: { userId: worker.id, returnedAt: null } });
    expect(activeCount).toBe(2);
  });
});
