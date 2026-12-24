import { Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { deleteImage, uploadImage, VEHICLE_INCIDENT_PHOTOS_FOLDER, VEHICLE_PHOTOS_FOLDER } from "../../config/storage";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { notifyRoles, sendPushToUser } from "../../utils/push";
import type {
  CreateFuelLogInput,
  CreateVehicleIncidentInput,
  CreateVehicleInput,
  ListVehicleIncidentsQuery,
  ResolveVehicleIncidentInput,
  UpdateVehicleInput,
} from "./vehicles.validators";

type AuthUser = { id: string; role: Role };

// Gestion completa de la flota (CRUD, cola de revision de incidentes) —
// mismo criterio que projects: gestion operativa, Mercaderista queda fuera
// a proposito (a diferencia de INVENTORY_ROLES, que si lo incluye para
// herramientas/materiales).
const MANAGERS: Role[] = [Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR];

const vehicleInclude = {
  assignedTo: { select: { id: true, name: true } },
} as const;

const fuelLogInclude = {
  recordedBy: { select: { id: true, name: true } },
} as const;

const vehicleIncidentInclude = {
  reportedBy: { select: { id: true, name: true } },
  vehicle: { select: { id: true, plate: true, brand: true, model: true } },
} as const;

async function getVehicleOrThrow(vehicleId: string) {
  const vehicle = await prisma.vehicle.findUnique({ where: { id: vehicleId } });
  if (!vehicle) {
    throw ApiError.notFound(ErrorCode.VEHICLE_NOT_FOUND, "Vehículo no encontrado");
  }
  return vehicle;
}

async function ensurePlateAvailable(plate: string, excludeVehicleId?: string) {
  const existing = await prisma.vehicle.findUnique({ where: { plate }, select: { id: true } });
  if (existing && existing.id !== excludeVehicleId) {
    throw ApiError.conflict(ErrorCode.VEHICLE_PLATE_TAKEN, "Ya existe un vehículo con esa placa");
  }
}

/** Sin este chequeo, asignar un assignedToId inexistente dejaba que la
 * violacion de FK de Postgres (vehicles_assignedToId_fkey) llegara sin
 * traducir hasta el cliente como un 500 -- mismo criterio que el resto del
 * modulo (ensurePlateAvailable, deleteVehicle) de dar un error claro antes
 * de tocar la DB. No se exige un rol especifico para assignedToId (un
 * vehiculo puede asignarse a cualquier usuario, incluido uso compartido de
 * oficina segun el comentario existente en vehicles.validators.ts).*/
async function ensureAssignedUserExists(userId: string | null | undefined) {
  if (!userId) {
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) {
    throw ApiError.badRequest(ErrorCode.USER_NOT_FOUND, "El usuario a asignar no existe");
  }
}

/** Dueño del vehiculo (assignedToId === self), o gestion — mismo criterio
 * que ToolIncidentReport.createToolIncidentReport, sin Mercaderista (ver
 * MANAGERS de este archivo). */
function ensureVehicleAccess(user: AuthUser, vehicle: { assignedToId: string | null }) {
  const isHolder = vehicle.assignedToId === user.id;
  if (!isHolder && !MANAGERS.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.VEHICLE_NOT_ASSIGNED_TO_YOU, "Este vehículo no está a tu cargo");
  }
}

export async function listVehicles() {
  return prisma.vehicle.findMany({ include: vehicleInclude, orderBy: { plate: "asc" } });
}

export async function listMyVehicles(userId: string) {
  return prisma.vehicle.findMany({
    where: { assignedToId: userId },
    include: vehicleInclude,
    orderBy: { plate: "asc" },
  });
}

export async function createVehicle(input: CreateVehicleInput) {
  await ensurePlateAvailable(input.plate);
  await ensureAssignedUserExists(input.assignedToId);
  return prisma.vehicle.create({ data: input, include: vehicleInclude });
}

export async function updateVehicle(vehicleId: string, input: UpdateVehicleInput) {
  await getVehicleOrThrow(vehicleId);
  if (input.plate) {
    await ensurePlateAvailable(input.plate, vehicleId);
  }
  if (input.assignedToId !== undefined) {
    await ensureAssignedUserExists(input.assignedToId);
  }
  return prisma.vehicle.update({ where: { id: vehicleId }, data: input, include: vehicleInclude });
}

/** Pone (o cambia) la foto del vehiculo; la anterior se borra de Cloudinary. */
export async function setVehiclePhoto(vehicleId: string, file: Express.Multer.File) {
  const existing = await getVehicleOrThrow(vehicleId);
  const uploaded = await uploadImage(file.buffer, { folder: VEHICLE_PHOTOS_FOLDER });
  const vehicle = await prisma.vehicle.update({
    where: { id: vehicleId },
    data: { photoUrl: uploaded.url, photoPublicId: uploaded.publicId },
    include: vehicleInclude,
  });
  await deleteVehiclePhotoBestEffort(existing.photoPublicId, vehicleId);
  return vehicle;
}

export async function removeVehiclePhoto(vehicleId: string) {
  const existing = await getVehicleOrThrow(vehicleId);
  const vehicle = await prisma.vehicle.update({
    where: { id: vehicleId },
    data: { photoUrl: null, photoPublicId: null },
    include: vehicleInclude,
  });
  await deleteVehiclePhotoBestEffort(existing.photoPublicId, vehicleId);
  return vehicle;
}

async function deleteVehiclePhotoBestEffort(publicId: string | null, vehicleId: string) {
  if (!publicId) {
    return;
  }
  try {
    await deleteImage(publicId);
  } catch (error) {
    console.error(`No se pudo borrar la foto anterior del vehiculo ${vehicleId} (public_id ${publicId}):`, error);
  }
}

/** No se puede borrar un vehiculo con tanqueadas o incidentes registrados —
 * ambos tienen la FK en Restrict (ver schema.prisma) para no perder el
 * historial; este chequeo previo da un error claro en vez de dejar que la
 * violacion de FK termine en un 500 sin traducir (mismo criterio que
 * deleteInventoryItem). */
export async function deleteVehicle(vehicleId: string) {
  await getVehicleOrThrow(vehicleId);

  const [anyFuelLog, anyIncident] = await Promise.all([
    prisma.fuelLog.findFirst({ where: { vehicleId }, select: { id: true } }),
    prisma.vehicleIncidentReport.findFirst({ where: { vehicleId }, select: { id: true } }),
  ]);
  if (anyFuelLog || anyIncident) {
    throw ApiError.conflict(
      ErrorCode.VEHICLE_HAS_RECORDS,
      "No se puede eliminar: este vehículo tiene tanqueadas o incidentes registrados",
    );
  }

  const deleted = await prisma.vehicle.delete({ where: { id: vehicleId } });
  await deleteVehiclePhotoBestEffort(deleted.photoPublicId, vehicleId);
}

/**
 * A diferencia de incidentes (ensureVehicleAccess, dueño O gestion),
 * registrar una tanqueada ya NO es autoservicio del trabajador -- ahora pasa
 * por una solicitud que resuelve el Mercaderista (ver
 * fuel-requests.service.ts::resolveFuelRequest, que crea el FuelLog real
 * dentro de su propia transaccion). Esta ruta HTTP directa queda solo para
 * gestion de flota (ej. cargar un gasto historico anterior al sistema de
 * solicitudes).
 */
export async function createFuelLog(user: AuthUser, vehicleId: string, input: CreateFuelLogInput) {
  await getVehicleOrThrow(vehicleId);
  if (!MANAGERS.includes(user.role)) {
    throw ApiError.forbidden(ErrorCode.VEHICLE_NOT_ASSIGNED_TO_YOU, "Este vehículo no está a tu cargo");
  }

  return prisma.fuelLog.create({
    data: {
      vehicleId,
      date: input.date,
      cost: input.cost,
      liters: input.liters,
      odometerReading: input.odometerReading,
      recordedById: user.id,
    },
    include: fuelLogInclude,
  });
}

export async function listFuelLogs(user: AuthUser, vehicleId: string) {
  const vehicle = await getVehicleOrThrow(vehicleId);
  ensureVehicleAccess(user, vehicle);

  return prisma.fuelLog.findMany({
    where: { vehicleId },
    include: fuelLogInclude,
    orderBy: { date: "desc" },
  });
}

export async function createVehicleIncident(
  user: AuthUser,
  vehicleId: string,
  input: CreateVehicleIncidentInput,
  file?: Express.Multer.File,
) {
  const vehicle = await getVehicleOrThrow(vehicleId);
  ensureVehicleAccess(user, vehicle);

  let photoFields: { photoUrl?: string; photoPublicId?: string } = {};
  if (file) {
    const uploaded = await uploadImage(file.buffer, { folder: VEHICLE_INCIDENT_PHOTOS_FOLDER });
    photoFields = { photoUrl: uploaded.url, photoPublicId: uploaded.publicId };
  }

  const created = await prisma.vehicleIncidentReport.create({
    data: {
      vehicleId,
      type: input.type,
      description: input.description,
      cost: input.cost,
      reportedById: user.id,
      ...photoFields,
    },
    include: vehicleIncidentInclude,
  });

  // Quienes atienden los reportes de vehiculo: gestion (no Mercaderista, ver vehicles.routes.ts).
  notifyRoles([Role.ADMINISTRADOR, Role.GERENTE, Role.SUPERVISOR], {
    title: "Reporte de vehículo",
    body: `${created.reportedBy.name}: ${created.vehicle.plate} — ${created.vehicle.brand} ${created.vehicle.model}`,
    url: "/vehicle-incidents",
  }).catch((error) => {
    console.error(`No se pudo notificar el reporte de vehículo ${created.id}:`, error);
  });

  return created;
}

export async function listVehicleIncidents(filters: ListVehicleIncidentsQuery) {
  return prisma.vehicleIncidentReport.findMany({
    where: {
      ...(filters.vehicleId ? { vehicleId: filters.vehicleId } : {}),
      ...(filters.status === "PENDIENTE" ? { resolvedAt: null } : {}),
      ...(filters.status === "RESUELTO" ? { resolvedAt: { not: null } } : {}),
    },
    include: vehicleIncidentInclude,
    orderBy: { reportedAt: "asc" },
  });
}

export async function resolveVehicleIncident(incidentId: string, input: ResolveVehicleIncidentInput) {
  const existing = await prisma.vehicleIncidentReport.findUnique({ where: { id: incidentId } });
  if (!existing) {
    throw ApiError.notFound(ErrorCode.VEHICLE_INCIDENT_NOT_FOUND, "Reporte no encontrado");
  }
  if (existing.resolvedAt) {
    throw ApiError.forbidden(ErrorCode.VEHICLE_INCIDENT_ALREADY_RESOLVED, "Este reporte ya fue resuelto");
  }

  const resolved = await prisma.vehicleIncidentReport.update({
    where: { id: incidentId },
    data: { resolvedAt: new Date(), resolutionNote: input.resolutionNote },
    include: vehicleIncidentInclude,
  });

  sendPushToUser(resolved.reportedById, {
    title: "Reporte de vehículo atendido",
    body: `${resolved.vehicle.plate} — ${resolved.vehicle.brand} ${resolved.vehicle.model}`,
    url: "/my-vehicle",
  }).catch((error) => {
    console.error(`No se pudo notificar al usuario ${resolved.reportedById} de la resolucion:`, error);
  });

  return resolved;
}

