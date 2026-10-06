import { AdvanceRequestStatus, Role, SalaryAdjustmentType } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { sendPushToUser } from "../../utils/push";

type AuthUser = { id: string; role: Role };

const requestInclude = {
  user: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const;

export async function createAdvanceRequest(user: AuthUser, input: { amount: number; note?: string }) {
  const pending = await prisma.advanceRequest.findFirst({
    where: { userId: user.id, status: AdvanceRequestStatus.PENDIENTE },
    select: { id: true },
  });
  if (pending) {
    throw ApiError.conflict(
      ErrorCode.ADVANCE_REQUEST_ALREADY_PENDING,
      "Ya tienes una solicitud de adelanto pendiente",
    );
  }

  const created = await prisma.advanceRequest.create({
    data: { userId: user.id, amount: input.amount, note: input.note },
    include: requestInclude,
  });

  notifyManagers(created.user.name, input.amount).catch((error) => {
    console.error(`No se pudo notificar la solicitud de adelanto ${created.id}:`, error);
  });

  return created;
}

async function notifyManagers(workerName: string, amount: number): Promise<void> {
  const managers = await prisma.user.findMany({
    where: { role: { in: [Role.ADMINISTRADOR, Role.GERENTE] }, isActive: true },
    select: { id: true },
  });
  await Promise.all(
    managers.map((manager) =>
      sendPushToUser(manager.id, { title: "Solicitud de adelanto", body: `${workerName}: ${amount}`, url: "/payroll" }),
    ),
  );
}

/** Mis solicitudes + mis adelantos/descuentos (incluidas las deudas o
 * compras que cargo el jefe), para que el trabajador vea que se le va a
 * restar a fin de mes. */
export async function getMyAdvances(userId: string) {
  const [requests, adjustments] = await Promise.all([
    prisma.advanceRequest.findMany({
      where: { userId },
      include: requestInclude,
      orderBy: { requestedAt: "desc" },
    }),
    prisma.salaryAdjustment.findMany({
      where: { userId },
      select: { id: true, type: true, amount: true, reason: true, effectiveDate: true },
      orderBy: { effectiveDate: "desc" },
    }),
  ]);
  return { requests, adjustments };
}

export async function listAdvanceRequests(filters: { status?: AdvanceRequestStatus }) {
  return prisma.advanceRequest.findMany({
    where: filters.status ? { status: filters.status } : {},
    include: requestInclude,
    orderBy: { requestedAt: "desc" },
  });
}

export async function resolveAdvanceRequest(
  resolver: AuthUser,
  requestId: string,
  input: { approved: boolean; note?: string },
) {
  const existing = await prisma.advanceRequest.findUnique({ where: { id: requestId } });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.ADVANCE_REQUEST_NOT_FOUND, "Solicitud de adelanto no encontrada");
  }
  if (existing.status !== AdvanceRequestStatus.PENDIENTE) {
    throw ApiError.conflict(ErrorCode.ADVANCE_REQUEST_ALREADY_RESOLVED, "Esta solicitud ya fue resuelta");
  }

  const resolution = { resolvedById: resolver.id, resolvedAt: new Date(), resolutionNote: input.note };

  const resolved = input.approved
    ? await prisma.$transaction(async (tx) => {
        // Al aprobar nace el adelanto de sueldo real: la liquidacion y el
        // Excel de fin de mes lo restan sin ningun paso manual extra.
        const adjustment = await tx.salaryAdjustment.create({
          data: {
            userId: existing.userId,
            type: SalaryAdjustmentType.ADELANTO,
            amount: existing.amount,
            reason: existing.note ? `Adelanto solicitado: ${existing.note}` : "Adelanto solicitado por el trabajador",
            effectiveDate: new Date(),
            createdById: resolver.id,
          },
        });
        return tx.advanceRequest.update({
          where: { id: requestId },
          data: { status: AdvanceRequestStatus.APROBADA, salaryAdjustmentId: adjustment.id, ...resolution },
          include: requestInclude,
        });
      })
    : await prisma.advanceRequest.update({
        where: { id: requestId },
        data: { status: AdvanceRequestStatus.RECHAZADA, ...resolution },
        include: requestInclude,
      });

  sendPushToUser(existing.userId, {
    title: input.approved ? "Adelanto aprobado" : "Adelanto rechazado",
    body: `${Number(existing.amount)}`,
    url: "/hours/advances",
  }).catch(() => undefined);

  return resolved;
}
