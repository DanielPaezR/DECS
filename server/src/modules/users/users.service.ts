import { Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";

/**
 * Todos los usuarios activos que pueden marcar horario (todos menos
 * Gerente, ver canPunchTimeClock en el cliente), hayan reportado ubicacion o
 * no (lat/lng/lastLocationAt quedan null si nunca reportaron) — el cliente
 * decide que hacer con cada caso: el mapa solo plotea a los que si tienen
 * coordenadas, pero la lista de estado del equipo necesita verlos a todos.
 */
export async function listWorkerLocations() {
  return prisma.user.findMany({
    where: {
      role: { not: Role.GERENTE },
      isActive: true,
    },
    select: {
      id: true,
      name: true,
      lastKnownLatitude: true,
      lastKnownLongitude: true,
      lastLocationAt: true,
    },
    orderBy: { lastLocationAt: "desc" },
  });
}

/**
 * Historial real de ubicaciones de un trabajador (ver LocationHistory,
 * alimentado con throttle desde autoCheck) — mismo criterio de visibilidad
 * que el mapa del equipo: cualquier rol que pueda marcar horario (todos
 * menos Gerente) reporta ubicacion, asi que cualquiera de ellos puede tener
 * historial.
 */
export async function getLocationHistory(userId: string, filters: { from?: Date; to?: Date }) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
  if (!user || user.role === Role.GERENTE) {
    throw ApiError.notFound(ErrorCode.USER_NOT_FOUND, "Usuario no encontrado");
  }

  return prisma.locationHistory.findMany({
    where: {
      userId,
      ...(filters.from || filters.to
        ? {
            recordedAt: {
              ...(filters.from ? { gte: filters.from } : {}),
              ...(filters.to ? { lte: filters.to } : {}),
            },
          }
        : {}),
    },
    select: { id: true, latitude: true, longitude: true, recordedAt: true, source: true, label: true },
    orderBy: { recordedAt: "asc" },
  });
}
