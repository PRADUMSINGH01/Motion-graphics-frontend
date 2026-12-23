import type { ExportPresetId, ProjectDoc } from "@reel/protocol";

export type PreviewToWorker =
  | { type: "init"; canvas: OffscreenCanvas }
  | { type: "setProject"; generation: number; doc: ProjectDoc }
  | { type: "loadVideo"; assetId: string; url: string; role: "proxy" | "master" }
  | { type: "loadImage"; assetId: string; url: string }
  | { type: "render"; id: number; frame: number }
  | { type: "releaseVideo"; assetId: string }
  | { type: "close" };

export type WorkerToPreview =
  | { type: "ready"; glVersion: string; renderer: string; maxTextureSize: number }
  | { type: "projectSet"; generation: number }
  | { type: "assetLoaded"; assetId: string; role: "proxy" | "master" | "image"; frameCount?: number; codec?: string; descriptionBytes?: number; width?: number; height?: number; elapsedMs: number }
  | { type: "assetError"; assetId: string; message: string }
  | { type: "rendered"; id: number; frame: number; elapsedMs: number; layerCount: number }
  | { type: "renderError"; id: number; frame: number; message: string; code: string }
  | { type: "workerError"; message: string };

export interface ExportAssetUrls {
  masterUrl: string;
  /** Present for video/audio assets that carry audio. */
  audioMasterUrl?: string;
  stillUrl?: string;
}

export interface ExportStartMessage {
  type: "start";
  doc: ProjectDoc;
  assets: Record<string, ExportAssetUrls>;
  width: number;
  height: number;
  fps: 30 | 60;
  videoBitrate: number;
  audioBitrate: number;
  /** Planar float PCM for left/right channels, already mixed offline at 48 kHz. */
  audioChannels: [ArrayBuffer, ArrayBuffer];
  presetId: ExportPresetId;
}

export type ExportToWorker =
  | ExportStartMessage
  | { type: "cancel" };

export interface ExportProgress {
  stage: "preparing" | "rendering" | "encoding" | "finalizing";
  framesDone: number;
  totalFrames: number;
  fpsAverage: number;
  etaSeconds: number | null;
  encoderResult?: { codec: string; hardwareAcceleration?: string; actualBitrate?: number };
}

export type ExportFromWorker =
  | { type: "ready"; supported: boolean; detail: string }
  | { type: "progress"; progress: ExportProgress }
  | { type: "done"; buffer: ArrayBuffer; mimeType: "video/mp4"; elapsedMs: number; frames: number; audioBytesEncoded?: number; encoderResult?: ExportProgress["encoderResult"] }
  | { type: "canceled" }
  | { type: "error"; code: string; message: string };
