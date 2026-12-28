import { z } from "zod";
import type { Request, Response } from "express";
import { ApiError } from "../../utils/ApiError";
import { ErrorCode } from "../../utils/errorCodes";
import { asyncHandler } from "../../utils/asyncHandler";
import * as evidencesService from "./evidences.service";
import { listEvidencesQuerySchema, reviewEvidenceSchema, uploadEvidenceSchema, registerEvidenceVideoSchema } from "./evidences.validators";

export const listForActivity = asyncHandler(async (req: Request, res: Response) => {
  const evidences = await evidencesService.listForActivity(req.user!, req.params.activityId);
  res.json({ evidences });
});

export const list = asyncHandler(async (req: Request, res: Response) => {
  const filters = listEvidencesQuerySchema.parse(req.query);
  const evidences = await evidencesService.listEvidences(filters);
  res.json({ evidences });
});

export const upload = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    throw ApiError.badRequest(ErrorCode.IMAGE_REQUIRED, "Falta la imagen (campo 'image')");
  }

  const { description, finish, finishedAt, clientUploadId } = uploadEvidenceSchema.parse(req.body);
  const evidence = await evidencesService.uploadEvidence(
    req.user!,
    req.params.activityId,
    req.file,
    description,
    clientUploadId,
  );
  const activity = finish ? await evidencesService.finishActivityWithEvidence(req.user!, req.params.activityId, finishedAt) : null;
  res.status(201).json({ evidence, activity });
});

// Video directo a Cloudinary (en pedazos, desde el telefono): primero la firma...
export const signVideoUpload = asyncHandler(async (req: Request, res: Response) => {
  const upload = await evidencesService.signEvidenceVideoUpload(req.user!, req.params.activityId);
  res.json({ upload });
});

// ...y cuando termino de subir, se registra como evidencia.
export const registerVideo = asyncHandler(async (req: Request, res: Response) => {
  const { publicId, description, finish, finishedAt, clientUploadId } = registerEvidenceVideoSchema.parse(req.body);
  const evidence = await evidencesService.registerUploadedEvidenceVideo(
    req.user!,
    req.params.activityId,
    publicId,
    description,
    clientUploadId,
  );
  const activity = finish ? await evidencesService.finishActivityWithEvidence(req.user!, req.params.activityId, finishedAt) : null;
  res.status(201).json({ evidence, activity });
});

export const review = asyncHandler(async (req: Request, res: Response) => {
  const { status, reviewComment } = reviewEvidenceSchema.parse(req.body);
  const evidence = await evidencesService.reviewEvidence(req.user!, req.params.evidenceId, status, reviewComment);
  res.json({ evidence });
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  await evidencesService.deleteEvidence(req.user!, req.params.evidenceId);
  res.status(204).send();
});

export const purgeMedia = asyncHandler(async (req: Request, res: Response) => {
  const { evidenceIds } = z.object({ evidenceIds: z.array(z.string().min(1)).min(1).max(500) }).parse(req.body);
  res.json(await evidencesService.purgeEvidenceMedia(req.user!, evidenceIds));
});
