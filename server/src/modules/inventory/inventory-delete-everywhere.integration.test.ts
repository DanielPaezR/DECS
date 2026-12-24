import { InventoryItemType, Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createInventoryItem, createTestProject } from "../../../tests/factories";

vi.mock("../../config/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/storage")>();
  return { ...actual, deleteImage: vi.fn().mockResolvedValue(undefined) };
});

describe("eliminar un item de todo lado (duplicados)", () => {
  it("con stock en un tecnico y uso en un proyecto: el normal no deja; 'de todo lado' lo quita todo", async () => {
    const gerente = await createAndLoginUser(app, { role: Role.GERENTE });
    const mercaderista = await createAndLoginUser(app, { role: Role.MERCADERISTA });
    const worker = await createAndLoginUser(app, { role: Role.TRABAJADOR_CAMPO });
    const project = await createTestProject({ createdById: gerente.user.id });
    const item = await createInventoryItem({ name: "Tubo duplicado", type: InventoryItemType.MATERIAL });
    await prisma.userMaterialStock.create({ data: { userId: worker.user.id, itemId: item.id, quantity: 3 } });
    await prisma.materialUsage.create({
      data: { projectId: project.id, itemId: item.id, quantity: 2, usedById: worker.user.id, source: "PERSONAL" },
    });
    const tool = await createInventoryItem({ name: "Taladro duplicado", type: InventoryItemType.HERRAMIENTA });
    await prisma.toolAssignment.create({ data: { itemId: tool.id, userId: worker.user.id } });

    const normal = await request(app).delete(`/api/inventory/${item.id}`).set(...authHeader(gerente.accessToken));
    expect(normal.status).toBe(409);

    const notAllowed = await request(app)
      .delete(`/api/inventory/${item.id}`)
      .query({ everywhere: "true" })
      .set(...authHeader(mercaderista.accessToken));
    expect(notAllowed.status).toBe(403);

    for (const id of [item.id, tool.id]) {
      const res = await request(app).delete(`/api/inventory/${id}`).query({ everywhere: "true" }).set(...authHeader(gerente.accessToken));
      expect(res.status).toBe(204);
    }
    expect(await prisma.inventoryItem.count({ where: { id: { in: [item.id, tool.id] } } })).toBe(0);
    expect(await prisma.userMaterialStock.count({ where: { itemId: item.id } })).toBe(0);
    expect(await prisma.materialUsage.count({ where: { itemId: item.id } })).toBe(0);
    expect(await prisma.toolAssignment.count({ where: { itemId: tool.id } })).toBe(0);
  });
});
