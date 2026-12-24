import { arubaDayRangeUtc } from "../../utils/geo";
import { FuelRequestStatus, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { deleteImage, FUEL_INVOICES_FOLDER, uploadImage } from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { sendPushToUser } from "../../utils/push";
import type { CreateFuelRequestInput, ListFuelRequestsQuery, ResolveFuelRequestInput } from "./fuel-requests.validators";

type AuthUser = { id: string; role: Role };

// Mismo MANAGERS que vehicles.service.ts (sin Mercaderista) -- quien puede
// PEDIR una tanqueada es el dueño del vehiculo o gestion de flota, distinto
// de INVENTORY_ROLES (con Mercaderista, sin Supervisor) que es quien puede
// RESOLVER la cola.
const MANAGERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];

const fuelRequestInclude = {
  vehicle: { select: { id: true, plate: true, brand: true, model: true } },
  requestedBy: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
  fuelLog: true,
} as const;

async function getVehicleOrThrow(vehicleId: string) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!vehicle) {
    throw ApiError.notFound(ErrorCode.VEHICLE_NOT_FOUND, "Vehículo no encontrado");
  }
  return vehicle;
}

async function getRequestOrThrow(requestId: string) {
  const request = await prisma.fuelRequest.findUnique({ where: { id: requestId } });
  if (!request) {
    throw ApiError.notFound(ErrorCode.FUEL_REQUEST_NOT_FOUND, "Solicitud de tanqueada no encontrada");
  }
  return request;
}

/** Push best-effort a todo Mercaderista/Administrador/Gerente activo (mismo
 * INVENTORY_ROLES que puede resolver la cola) -- un fallo en un usuario no
 * debe afectar a los demas ni al flujo de creacion de la solicitud. */
async function notifyInventoryRoles(payload: { title: string; body: string; url?: string }): Promise<void> {
  const recipients = await prisma.user.findMany({
    where: { isActive: true, role: { in: [Role.MERCADERISTA, Role.ADMINISTRADOR, Role.GERENTE] } },
    select: { id: true },
  });
  await Promise.all(
    recipients.map((recipient) =>
      sendPushToUser(recipient.id, payload).catch((error) => {
        console.error(`No se pudo notificar al usuario ${recipient.id} de una solicitud de tanqueada:`, error);
      }),
    ),
  );
}

/** Filtro por dia: el dia en que se tanqueo (FuelLog.date, guardado como
 * fecha sin hora = medianoche UTC de ese dia) o, si todavia no se tanqueo, el
 * dia (hora de Aruba) en que se pidio. */
function dayWhere(date: string | undefined) {
  if (!date) {
    return {};
  }
  const fuelDayStart = new Date(`${date}T00:00:00.000Z`);
  const fuelDayEnd = new Date(fuelDayStart.getTime() + 24 * 60 * 60 * 1000);
  const { start, end } = arubaDayRangeUtc(date);
  return {
    OR: [
      { fuelLog: { date: { gte: fuelDayStart, lt: fuelDayEnd } } },
      { fuelLogId: null, requestedAt: { gte: start, lt: end } },
    ],
  };
}

export async function listFuelRequests(filters: ListFuelRequestsQuery) {
  return prisma.fuelRequest.findMany({
    where: { ...(filters.status ? { status: filters.status } : {}), ...dayWhere(filters.date) },
    include: fuelRequestInclude,
    orderBy: { requestedAt: filters.date ? "desc" : "asc" },
  });
}

/** Historial propio del trabajador que pidio -- mas reciente primero, mismo
 * criterio que listMyMaterialRequests (la cola de gestion arriba es FIFO
 * ascendente, esto es "lo mio", mas nuevo primero). */
export async function listMyFuelRequests(userId: string, filters: ListFuelRequestsQuery) {
  return prisma.fuelRequest.findMany({
    where: { requestedById: userId, ...(filters.status ? { status: filters.status } : {}), ...dayWhere(filters.date) },
    include: fuelRequestInclude,
    orderBy: { requestedAt: "desc" },
  });
}

/** Mismo criterio de acceso que ensureVehicleAccess en vehicles.service.ts
 * (dueño del vehiculo o gestion de flota) -- no se reusa esa funcion
 * directamente para no crear una dependencia cruzada entre modulos por un
 * chequeo de 3 lineas. */
export async function createFuelRequest(user: AuthUser, input: CreateFuelRequestInput) {
  const { vehicleId } = input;
  const vehicle = await getVehicleOrThrow(vehicleId);
  const isHolder = vehicle.assignedToId === user.id;
  if (!isHolder && !MANAGERS.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.VEHICLE_NOT_ASSIGNED_TO_YOU, "Este vehículo no está a tu cargo");
  }

  // Una sola pendiente a la vez por vehiculo -- mismo criterio que
  // requestToolTransfer (no tiene sentido acumular varias solicitudes de lo
  // mismo mientras la primera sigue sin resolver).
  const existingPending = await prisma.fuelRequest.findFirst({
    where: { vehicleId, status: FuelRequestStatus.PENDIENTE },
  });
  if (existingPending) {
    throw ApiError.conflict(
      ErrorCode.FUEL_REQUEST_ALREADY_PENDING,
      "Ya hay una solicitud de tanqueada pendiente para este vehículo",
    );
  }

  const created = await prisma.fuelRequest.create({
    data: { vehicleId, requestedById: user.id, note: input.note },
    include: fuelRequestInclude,
  });

  notifyInventoryRoles({
    title: "Solicitud de tanqueada",
    body: `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}`,
    url: "/fuel-requests",
  }).catch((error) => {
    console.error(`No se pudo notificar la solicitud de tanqueada ${created.id}:`, error);
  });

  return created;
}

/**
 * Completar crea el FuelLog real dentro de la misma transaccion (con los
 * datos que recien ahora conoce el Mercaderista) y lo enlaza a la solicitud
 * -- rechazar solo cambia el estado, nunca crea un FuelLog. Cualquiera de
 * INVENTORY_ROLES puede resolver, no solo quien la pidio originalmente ver
 * (a diferencia de ToolTransferRequest, aca no hay un destinatario
 * especifico que "acepte", es una cola de trabajo compartida).
 */
export async function resolveFuelRequest(
  user: AuthUser,
  requestId: string,
  input: ResolveFuelRequestInput,
  invoice?: Express.Multer.File,
) {
  const existing = await getRequestOrThrow(requestId);
  if (existing.status !== FuelRequestStatus.PENDIENTE) {
    throw ApiError.forbidden(ErrorCode.FUEL_REQUEST_ALREADY_RESOLVED, "Esta solicitud ya fue resuelta");
  }

  // Foto de la factura (opcional), solo al completar. Se sube antes de la
  // transaccion; si algo falla despues se borra para no dejarla huerfana.
  let invoicePhoto: { url: string; publicId: string } | null = null;
  if (invoice && input.status === FuelRequestStatus.COMPLETADA) {
    invoicePhoto = await uploadImage(invoice.buffer, { folder: FUEL_INVOICES_FOLDER });
  }

  const resolved = await resolveInDb(user, requestId, existing.vehicleId, input, invoicePhoto).catch(async (error) => {
    if (invoicePhoto) {
      await deleteImage(invoicePhoto.publicId).catch(() => undefined);
    }
    throw error;
  });

  sendPushToUser(existing.requestedById, {
    title:
      input.status === FuelRequestStatus.COMPLETADA ? "Tanqueada completada" : "Solicitud de tanqueada rechazada",
    body: `${resolved.vehicle.plate} — ${resolved.vehicle.brand} ${resolved.vehicle.model}`,
    url: "/my-vehicle",
  }).catch((error) => {
    console.error(`No se pudo notificar al trabajador ${existing.requestedById} de la resolucion de tanqueada:`, error);
  });

  return resolved;
}

async function resolveInDb(
  user: AuthUser,
  requestId: string,
  vehicleId: string,
  input: ResolveFuelRequestInput,
  invoicePhoto: { url: string; publicId: string } | null,
) {
  return input.status === FuelRequestStatus.RECHAZADA
      ? await prisma.fuelRequest.update({
          where: { id: requestId },
          data: {
            status: FuelRequestStatus.RECHAZADA,
            resolvedById: user.id,
            resolvedAt: new Date(),
            resolutionNote: input.resolutionNote,
          },
          include: fuelRequestInclude,
        })
      : await prisma.$transaction(async (tx) => {
          const fuelLog = await tx.fuelLog.create({
            data: {
              vehicleId,
              date: input.date,
              cost: input.cost,
              liters: input.liters,
              odometerReading: input.odometerReading,
              invoicePhotoUrl: invoicePhoto?.url,
              invoicePhotoPublicId: invoicePhoto?.publicId,
              recordedById: user.id,
            },
          });
          return tx.fuelRequest.update({
            where: { id: requestId },
            data: {
              status: FuelRequestStatus.COMPLETADA,
              resolvedById: user.id,
              resolvedAt: new Date(),
              resolutionNote: input.resolutionNote,
              fuelLogId: fuelLog.id,
            },
            include: fuelRequestInclude,
          });
        });
}
