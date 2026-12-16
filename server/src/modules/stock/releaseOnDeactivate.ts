import { MaterialTransferStatus, ToolTransferStatus } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { backToDeposit } from "../tool-assignments/tool-assignments.service";
import { returnPendingDeliveriesToDeposit } from "./stock.service";

/**
 * Al desactivar a alguien, lo que iba hacia el y todavia no acepto no puede
 * quedar congelado (antes "desaparecia": ya no estaba en el Deposito y nadie
 * lo podia aceptar):
 * - envios de material del Deposito -> vuelven al Deposito;
 * - herramientas asignadas sin aceptar -> vuelven al Deposito;
 * - pases de material y de herramientas hacia el -> se rechazan (no
 *   reservaban nada: el material/herramienta sigue con quien lo enviaba).
 * Lo que YA tenia a su nombre no se toca: sigue visible en Inventario ->
 * Técnicos (marcado "Inactivo") para que la Mercaderista lo recoja.
 */
export async function releasePendingForDeactivatedUser(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await returnPendingDeliveriesToDeposit(tx, { toUserId: userId });

    const pendingTools = await tx.toolAssignment.findMany({
      where: { userId, pendingAcceptance: true, returnedAt: null },
      select: { id: true, itemId: true },
    });
    for (const assignment of pendingTools) {
      const claimed = await tx.toolAssignment.updateMany({
        where: { id: assignment.id, pendingAcceptance: true, returnedAt: null },
        data: { pendingAcceptance: false, returnedAt: new Date() },
      });
      if (claimed.count === 1) {
        await backToDeposit(tx, assignment.itemId);
      }
    }

    const resolvedAt = new Date();
    await tx.userMaterialTransfer.updateMany({
      where: { toUserId: userId, status: MaterialTransferStatus.PENDIENTE },
      data: { status: MaterialTransferStatus.RECHAZADA, resolvedAt, resolutionNote: "Usuario desactivado" },
    });
    await tx.toolTransferRequest.updateMany({
      where: { toUserId: userId, status: ToolTransferStatus.PENDIENTE },
      data: { status: ToolTransferStatus.RECHAZADA, resolvedAt, resolutionNote: "Usuario desactivado" },
    });
  });
}
