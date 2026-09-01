import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createTestUser } from "../../../tests/factories";
import { createVehicle, updateVehicle } from "./vehicles.service";

function plate() {
  return `TEST-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

describe("vehicles — assignedToId debe referenciar un usuario real (no un 500 crudo de Prisma)", () => {
  it("createVehicle rechaza con un error controlado si assignedToId no existe", async () => {
    await expect(
      createVehicle({
        plate: plate(),
        brand: "Toyota",
        model: "Hilux",
        year: 2020,
        assignedToId: "usuario-que-no-existe",
      }),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: "USER_NOT_FOUND" });
  });

  it("updateVehicle rechaza con un error controlado si assignedToId no existe", async () => {
    const vehicle = await createVehicle({ plate: plate(), brand: "Toyota", model: "Hilux", year: 2020 });

    await expect(
      updateVehicle(vehicle.id, { assignedToId: "usuario-que-no-existe" }),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: "USER_NOT_FOUND" });
  });

  it("createVehicle SI acepta un assignedToId real", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const vehicle = await createVehicle({
      plate: plate(),
      brand: "Toyota",
      model: "Hilux",
      year: 2020,
      assignedToId: user.id,
    });
    expect(vehicle.assignedTo?.id).toBe(user.id);
  });

  it("un mismo trabajador puede tener mas de un vehiculo asignado (sin restriccion, por diseno)", async () => {
    const { user } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const v1 = await createVehicle({ plate: plate(), brand: "Toyota", model: "Hilux", year: 2020, assignedToId: user.id });
    const v2 = await createVehicle({ plate: plate(), brand: "Ford", model: "Ranger", year: 2021, assignedToId: user.id });
    expect(v1.assignedTo?.id).toBe(user.id);
    expect(v2.assignedTo?.id).toBe(user.id);
  });
});
