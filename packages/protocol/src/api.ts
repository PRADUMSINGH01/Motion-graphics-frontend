import { z } from "zod";

export const ASSET_STATUSES = ["uploading", "queued", "probing", "preview_ready", "ready", "failed", "deleted"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const AssetKindSchema = z.enum(["video", "image", "audio"]);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const DerivativeKeysSchema = z.object({
  original: z.string(),
  renderMaster: z.string().optional(),
  previewProxy: z.string().optional(),
  audioMaster: z.string().optional(),
  audioPreview: z.string().optional(),
  peaks: z.string().optional(),
  poster: z.string().optional(),
  filmstripPrefix: z.string().optional(),
  stillMaster: z.string().optional(),
});
export type DerivativeKeys = z.infer<typeof DerivativeKeysSchema>;

export const ProbeSummarySchema = z.object({
  durationSeconds: z.number().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: z.number().positive().optional(),
  videoCodec: z.string().optional(),
  audioCodec: z.string().optional(),
  hasAudio: z.boolean(),
  isHdr: z.boolean(),
  rotation: z.number().int().optional(),
});
export type ProbeSummary = z.infer<typeof ProbeSummarySchema>;

export const AssetRecordSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: AssetKindSchema,
  displayName: z.string(),
  status: z.enum(ASSET_STATUSES),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  sha256: z.string().nullable(),
  bytes: z.number().int().nonnegative(),
  probe: ProbeSummarySchema.nullable(),
  derivatives: DerivativeKeysSchema.nullable(),
  masterFrames: z.number().int().nonnegative().nullable(),
  pipelineVersion: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});
export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export const EXPORT_PRESETS = {
  "reel-1080p30-v1": { width: 1080, height: 1920, fps: 30, videoBitrate: 10_000_000, audioBitrate: 192_000, label: "1080p · 30 fps" },
  "reel-1080p60-v1": { width: 1080, height: 1920, fps: 60, videoBitrate: 16_000_000, audioBitrate: 192_000, label: "1080p · 60 fps" },
  "draft-720p-v1": { width: 720, height: 1280, fps: 30, videoBitrate: 4_000_000, audioBitrate: 128_000, label: "720p draft" },
} as const;
export type ExportPresetId = keyof typeof EXPORT_PRESETS;

export const ExportJobStateSchema = z.enum(["queued", "preparing", "rendering", "encoding", "uploading", "ready", "failed", "canceled"]);
export type ExportJobState = z.infer<typeof ExportJobStateSchema>;

export interface ApiProblem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  retryable: boolean;
  requestId?: string;
}

export interface ProjectUpdateRequest {
  baseRevision: number;
  doc: import("./project.js").ProjectDoc;
}

export interface ProjectUpdateResponse {
  revision: number;
  updatedAt: string;
}

export interface ProjectConflictResponse extends ApiProblem {
  code: "revision_conflict";
  currentRevision: number;
  currentUpdatedAt: string;
}
