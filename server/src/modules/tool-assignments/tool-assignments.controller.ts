import { z } from "zod";
import type { Request, Response } from "express";
import { ApiError } from "../../utils/ApiError";
import { asyncHandler } from "../../utils/asyncHandler";
import { ErrorCode } from "../../utils/errorCodes";
import * as toolAssignmentsService from "./tool-assignments.service";
import {
  createToolAssignmentSchema,
  createToolTransferRequestSchema,
  listToolAssignmentsQuerySchema,
  resolveToolTransferRequestSchema,
} from "./tool-assignments.validators";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const filters = listToolAssignmentsQuerySchema.parse(req.query);
  const assignments = await toolAssignmentsService.listToolAssignments(filters);
  res.json({ assignments });
});

export const listMine = asyncHandler(async (req: Request, res: Response) => {
  const assignments = await toolAssignmentsService.listToolAssignments({ userId: req.user!.id, active: true });
  // Lo que falta aceptar sale aparte (GET /pending-mine).
  res.json({ assignments: assignments.filter((assignment) => !assignment.pendingAcceptance) });
});

/** "Que hay cargado en mi Ban" -- vehicleId llega por query (un trabajador
 * podria tener mas de un vehiculo a cargo, aunque no sea lo usual). */
export const listVehicleMine = asyncHandler(async (req: Request, res: Response) => {
  const filters = listToolAssignmentsQuerySchema.parse(req.query);
  if (!filters.vehicleId) {
    throw ApiError.badRequest(ErrorCode.VALIDATION_ERROR, "vehicleId es requerido");
  }
  const assignments = await toolAssignmentsService.listVehicleToolAssignments(req.user!, filters.vehicleId, filters);
  res.json({ assignments });
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const input = createToolAssignmentSchema.parse(req.body);
  const assignment = await toolAssignmentsService.createToolAssignment(input);
  res.status(201).json({ assignment });
});

export const returnAssignment = asyncHandler(async (req: Request, res: Response) => {
  const assignment = await toolAssignmentsService.returnToolAssignment(req.params.assignmentId);
  res.json({ assignment });
});

export const requestTransfer = asyncHandler(async (req: Request, res: Response) => {
  const input = createToolTransferRequestSchema.parse(req.body);
  const request = await toolAssignmentsService.requestToolTransfer(req.user!, req.params.assignmentId, input);
  res.status(201).json({ request });
});

export const listMyTransferRequests = asyncHandler(async (req: Request, res: Response) => {
  const requests = await toolAssignmentsService.listMyToolTransferRequests(req.user!.id);
  res.json({ requests });
});

/** Transferencias dirigidas a una Ban a cargo del trabajador -- el mismo
 * trabajador las aprueba/rechaza desde "Mi vehiculo" (ver
 * resolveToolTransferRequest, que ya sabe resolver por el lado del vehiculo). */
export const listDepositTransferRequests = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ requests: await toolAssignmentsService.listDepositToolTransferRequests() });
});

export const listVehicleTransferRequests = asyncHandler(async (req: Request, res: Response) => {
  const requests = await toolAssignmentsService.listVehicleToolTransferRequests(req.user!.id);
  res.json({ requests });
});

export const resolveTransfer = asyncHandler(async (req: Request, res: Response) => {
  const input = resolveToolTransferRequestSchema.parse(req.body);
  const request = await toolAssignmentsService.resolveToolTransferRequest(req.user!, req.params.id, input);
  res.json({ request });
});

export const listPendingMine = asyncHandler(async (req: Request, res: Response) => {
  res.json({ assignments: await toolAssignmentsService.listMyPendingToolAssignments(req.user!.id) });
});

export const resolveAssignment = asyncHandler(async (req: Request, res: Response) => {
  const approved = z.object({ approved: z.boolean() }).parse(req.body).approved;
  res.json({ assignment: await toolAssignmentsService.resolveToolAssignment(req.user!, req.params.id, approved) });
});
