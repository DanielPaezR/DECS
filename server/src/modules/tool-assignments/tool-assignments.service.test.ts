import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { prisma } from "../../config/prisma";
import { createTestUser } from "../../../tests/factories";
import { createToolAssignment, resolveToolAssignment, returnToolAssignment } from "./tool-assignments.service";

async function createTool(name = "Taladro", stockQuantity = 1) {
  return prisma.inventoryItem.create({
    data: { name, type: InventoryItemType.HERRAMIENTA, unit: "unidad", stockQuantity },
  });
}

async function stockOf(itemId: string) {
  return (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: itemId } })).stockQuantity;
}

describe("tool-assignments — herramientas por cantidad en el Deposito", () => {
  it("entregar descuenta una unidad; con 2 en el Deposito se entregan a dos tecnicos y queda en el catalogo en 0", async () => {
    const tool = await createTool("Rotomartillo", 2);
    const { user: workerA } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: workerC } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    await createToolAssignment({ itemId: tool.id, userId: workerA.id });
    await createToolAssignment({ itemId: tool.id, userId: workerB.id });
    expect(await stockOf(tool.id)).toBe(0);
    // Sigue en el catalogo (no se borra) con cantidad 0.
    expect(await prisma.inventoryItem.findUnique({ where: { id: tool.id } })).not.toBeNull();

    await expect(createToolAssignment({ itemId: tool.id, userId: workerC.id })).rejects.toMatchObject({
      statusCode: 409,
      errorCode: "TOOL_OUT_OF_STOCK",
    });
    expect(await prisma.toolAssignment.count({ where: { itemId: tool.id, returnedAt: null } })).toBe(2);

    // Se compran 3 mas: solo se suma la cantidad y se puede volver a entregar.
    await prisma.inventoryItem.update({ where: { id: tool.id }, data: { stockQuantity: 3 } });
    await createToolAssignment({ itemId: tool.id, userId: workerC.id });
    expect(await stockOf(tool.id)).toBe(2);
  });

  it("al rechazarla o devolverla, la unidad vuelve al Deposito", async () => {
    const tool = await createTool("Escalera", 1);
    const { user: workerA } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const { user: workerB } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const first = await createToolAssignment({ itemId: tool.id, userId: workerA.id });
    expect(await stockOf(tool.id)).toBe(0);
    await resolveToolAssignment({ id: workerA.id, role: Role.TRABAJADOR_CAMPO }, first.id, false);
    expect(await stockOf(tool.id)).toBe(1);

    const second = await createToolAssignment({ itemId: tool.id, userId: workerB.id });
    await resolveToolAssignment({ id: workerB.id, role: Role.TRABAJADOR_CAMPO }, second.id, true);
    expect(await stockOf(tool.id)).toBe(0);
    await returnToolAssignment(second.id);
    expect(await stockOf(tool.id)).toBe(1);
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
