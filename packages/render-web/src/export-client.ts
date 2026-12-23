import { EXPORT_PRESETS, type ExportPresetId, type ProjectDoc } from "@reel/protocol";
import { renderOfflineMix } from "./audio-mix.js";
import type { ExportAssetUrls, ExportFromWorker, ExportProgress, ExportStartMessage, ExportToWorker } from "./messages.js";

export interface LocalExportInput {
  doc: ProjectDoc;
  assets: Record<string, ExportAssetUrls>;
  presetId: ExportPresetId;
  /** Optional override for tests/capability tuning. */
  bitrateScale?: number;
}

export interface LocalExportResult {
  buffer: ArrayBuffer;
  mimeType: "video/mp4";
  elapsedMs: number;
  frames: number;
  encoderResult?: ExportProgress["encoderResult"];
}

export interface LocalExportHandlers {
  onProgress?: (progress: ExportProgress) => void;
  onAudioProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export class ExportCanceledError extends Error {
  constructor() { super("Export canceled"); this.name = "ExportCanceledError"; }
}

export class ExportError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = "ExportError"; }
}

/**
 * Runs a local final export: offline audio mix in this realm, then an isolated
 * worker for full-resolution decode → composite → encode → mux.
 */
export async function exportLocal(input: LocalExportInput, handlers: LocalExportHandlers = {}): Promise<LocalExportResult> {
  if (handlers.signal?.aborted) throw new ExportCanceledError();
  const preset = EXPORT_PRESETS[input.presetId];
  const { doc, assets } = input;
  handlers.onProgress?.({ stage: "preparing", framesDone: 0, totalFrames: doc.durationFrames, fpsAverage: 0, etaSeconds: null });
  const audioUrls: Record<string, string | undefined> = {};
  for (const [assetId, urls] of Object.entries(assets)) audioUrls[assetId] = urls.audioMasterUrl;
  const mix = await renderOfflineMix(doc, audioUrls, { onProgress: handlers.onAudioProgress });
  if (handlers.signal?.aborted) throw new ExportCanceledError();

  const worker = new Worker(new URL("./export.worker.ts", import.meta.url), { type: "module", name: "reel-export" });
  let aborted = false;
  const onAbort = () => {
    aborted = true;
    const message: ExportToWorker = { type: "cancel" };
    worker.postMessage(message);
  };
  handlers.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await new Promise<LocalExportResult>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ExportFromWorker>) => {
        const message = event.data;
        if (message.type === "progress") handlers.onProgress?.(message.progress);
        else if (message.type === "done") resolve({ buffer: message.buffer, mimeType: message.mimeType, elapsedMs: message.elapsedMs, frames: message.frames, ...(message.encoderResult ? { encoderResult: message.encoderResult } : {}) });
        else if (message.type === "canceled") reject(new ExportCanceledError());
        else if (message.type === "error") reject(new ExportError(message.code, message.message));
      };
      worker.onerror = (event) => {
        if (aborted) reject(new ExportCanceledError());
        else reject(new ExportError("export_worker_crashed", event.message || "Export worker crashed"));
      };
      const start: ExportStartMessage = {
        type: "start",
        doc,
        assets,
        width: preset.width,
        height: preset.height,
        fps: preset.fps,
        videoBitrate: Math.round(preset.videoBitrate * (input.bitrateScale ?? 1)),
        audioBitrate: preset.audioBitrate,
        audioChannels: [mix.channels[0].buffer as ArrayBuffer, mix.channels[1].buffer as ArrayBuffer],
        presetId: input.presetId,
      };
      worker.postMessage(start, [start.audioChannels[0], start.audioChannels[1]]);
    });
  } finally {
    handlers.signal?.removeEventListener("abort", onAbort);
    worker.terminate();
  }
}
