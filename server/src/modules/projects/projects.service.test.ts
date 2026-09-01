import { ProjectPropertyType, ProjectWorkType } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { prisma } from "../../config/prisma";
import { createTestUser } from "../../../tests/factories";
import { createProject, updateProject } from "./projects.service";

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Proyecto de prueba",
    address: "Calle Falsa 123",
    propertyType: ProjectPropertyType.RESIDENCIAL,
    workType: ProjectWorkType.INSTALACION_NUEVA,
    ...overrides,
  };
}

describe("projects — clientId debe referenciar un cliente real (no un 500 crudo de Prisma)", () => {
  it("createProject rechaza con un error controlado si clientId no existe", async () => {
    const { user: creator } = await createTestUser();

    await expect(
      createProject(creator.id, baseInput({ clientId: "cliente-que-no-existe" })),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: "CLIENT_NOT_FOUND" });
  });

  it("updateProject rechaza con un error controlado si clientId no existe", async () => {
    const { user: creator } = await createTestUser();
    const project = await createProject(creator.id, baseInput());

    await expect(
      updateProject(project.id, { clientId: "cliente-que-no-existe" }),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: "CLIENT_NOT_FOUND" });
  });

  it("createProject SI acepta un clientId real", async () => {
    const { user: creator } = await createTestUser();
    const client = await prisma.client.create({ data: { name: "Cliente real", phone: "297-555-0000" } });

    const project = await createProject(creator.id, baseInput({ clientId: client.id }));
    expect(project.clientId).toBe(client.id);
  });

  it("clientId: null desvincula el proyecto de su cliente (caso legitimo, no debe rechazarse)", async () => {
    const { user: creator } = await createTestUser();
    const client = await prisma.client.create({ data: { name: "Cliente real", phone: "297-555-0000" } });
    const project = await createProject(creator.id, baseInput({ clientId: client.id }));

    const updated = await updateProject(project.id, { clientId: null });
    expect(updated.clientId).toBeNull();
  });
});
