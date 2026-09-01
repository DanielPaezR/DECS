import { AgendaEventType, Role } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import type { CreateAgendaEventInput, UpdateAgendaEventInput } from "./agenda-events.validators";

type AuthUser = { id: string; role: Role };

// GERENTE tiene el mismo acceso que ADMINISTRADOR (antiguo JEFE) en todo lo
// existente, incluida la edicion/borrado de un evento ajeno.
const ADMIN_ROLES: Role[] = [Role.ADMINISTRADOR, Role.GERENTE];

const agendaEventInclude = {
  createdBy: { select: { id: true, name: true } },
  participants: { include: { user: { select: { id: true, name: true, photoUrl: true } } } },
} as const;

function serializeEvent<T extends { participants: { user: unknown }[] }>(event: T) {
  const { participants, ...rest } = event;
  return { ...rest, participants: participants.map((p) => p.user) };
}

async function resolveParticipantIds(participantIds: string[] | undefined) {
  const ids = Array.from(new Set(participantIds ?? []));
  if (ids.length === 0) {
    return ids;
  }

  // isActive: true -- mismo criterio que chat.service.ts::getProjectChatRecipientIds:
  // un usuario desactivado no debe quedar agregado a nada nuevo, aunque su id
  // siga siendo valido en la base (historial existente no se toca por esto).
  const existing = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
  if (existing.length !== ids.length) {
    throw ApiError.badRequest(ErrorCode.AGENDA_EVENT_INVALID_PARTICIPANT, "Uno o mas participantes no existen");
  }

  return ids;
}

/**
 * ADMINISTRADOR/GERENTE ven TODOS los eventos del rango, sin excepcion
 * (supervision completa) — revertido a este criterio original tras probar
 * la version "agenda 100% personal" un par de rondas atras. El resto
 * (SUPERVISOR, TRABAJADOR_CAMPO) sigue con la regla personal sin cambios:
 * solo ve un evento si es el creador, o si quedo agregado como
 * participante — un evento sin participantes es privado para su creador.
 */
export async function listAgendaEvents(
  user: AuthUser,
  from: Date,
  to: Date,
  filters: { userId?: string; type?: AgendaEventType } = {},
) {
  const events = await prisma.agendaEvent.findMany({
    where: {
      AND: [
        { startAt: { lte: to } },
        { OR: [{ endAt: { gte: from } }, { endAt: null, startAt: { gte: from } }] },
        ...(ADMIN_ROLES.includes(user.role)
          ? []
          : [{ OR: [{ createdById: user.id }, { participants: { some: { userId: user.id } } }] }]),
        ...(filters.type ? [{ type: filters.type }] : []),
        // Filtro de FilterBar por "trabajador": eventos donde esa persona es
        // creadora o participante — no reemplaza la regla de visibilidad de
        // arriba, se combina con AND (ej. un Supervisor filtrando por otro
        // usuario nunca va a ver nada, porque su propia regla ya lo impide).
        ...(filters.userId
          ? [{ OR: [{ createdById: filters.userId }, { participants: { some: { userId: filters.userId } } }] }]
          : []),
      ],
    },
    include: agendaEventInclude,
    orderBy: { startAt: "asc" },
  });

  return events.map(serializeEvent);
}

export async function createAgendaEvent(user: AuthUser, input: CreateAgendaEventInput) {
  const participantIds = await resolveParticipantIds(input.participantIds);

  const event = await prisma.agendaEvent.create({
    data: {
      title: input.title,
      description: input.description,
      startAt: input.startAt,
      endAt: input.endAt,
      type: input.type,
      createdById: user.id,
      participants: { create: participantIds.map((userId) => ({ userId })) },
    },
    include: agendaEventInclude,
  });

  return serializeEvent(event);
}

async function ensureEditAccess(user: AuthUser, eventId: string) {
  const event = await prisma.agendaEvent.findUnique({ where: { id: eventId } });
  if (!event) {
    throw ApiError.notFound(ErrorCode.AGENDA_EVENT_NOT_FOUND, "Evento no encontrado");
  }

  if (!ADMIN_ROLES.includes(user.role) && event.createdById !== user.id) {
    throw ApiError.forbidden(ErrorCode.AGENDA_EVENT_EDIT_FORBIDDEN, "No puedes editar este evento");
  }

  return event;
}

export async function updateAgendaEvent(user: AuthUser, eventId: string, input: UpdateAgendaEventInput) {
  const existing = await ensureEditAccess(user, eventId);

  const nextStartAt = input.startAt ?? existing.startAt;
  const nextEndAt = input.endAt === undefined ? existing.endAt : input.endAt;
  if (nextEndAt && nextEndAt < nextStartAt) {
    throw ApiError.badRequest(ErrorCode.AGENDA_EVENT_END_BEFORE_START, "endAt no puede ser anterior a startAt");
  }

  const participantIds = await resolveParticipantIds(input.participantIds);

  const event = await prisma.$transaction(async (tx) => {
    // Reemplaza la lista completa de participantes (no un merge/agregado).
    await tx.agendaEventParticipant.deleteMany({ where: { eventId } });

    return tx.agendaEvent.update({
      where: { id: eventId },
      data: {
        title: input.title,
        description: input.description,
        startAt: input.startAt,
        endAt: input.endAt,
        type: input.type,
        participants: { create: participantIds.map((userId) => ({ userId })) },
      },
      include: agendaEventInclude,
    });
  });

  return serializeEvent(event);
}

export async function deleteAgendaEvent(user: AuthUser, eventId: string) {
  await ensureEditAccess(user, eventId);
  await prisma.agendaEvent.delete({ where: { id: eventId } });
}
