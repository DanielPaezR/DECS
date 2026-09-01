import { Role } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { createTestUser } from "../../../tests/factories";

// sendPushToUser pega contra web-push real (VAPID) -- se mockea para poder
// inspeccionar el payload (title/body/url) sin depender de una suscripcion
// real ni de la red. El resto del modulo se importa normal.
vi.mock("../../utils/push", () => ({ sendPushToUser: vi.fn().mockResolvedValue(undefined) }));

describe("emergencies — la URL del push debe apuntar a una ruta real del cliente", () => {
  it("assignWorker manda el push con url '/my-emergencies' (la ruta real, ver client/src/App.tsx), no '/emergencies/mine'", async () => {
    const { sendPushToUser } = await import("../../utils/push");
    const { assignWorker, createEmergency } = await import("./emergencies.service");
    const { user: manager } = await createTestUser({ role: Role.SUPERVISOR });
    const { user: worker } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });

    const emergency = await createEmergency(manager.id, { title: "Emergencia de prueba", description: "x" });
    await assignWorker(emergency.id, { userId: worker.id });

    expect(sendPushToUser).toHaveBeenCalledWith(
      worker.id,
      expect.objectContaining({ url: "/my-emergencies" }),
      expect.anything(),
    );
  });
});
