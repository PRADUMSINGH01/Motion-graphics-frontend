/// <reference lib="webworker" />
import { evaluate } from "@reel/engine";
import { AUDIO_SAMPLE_RATE, type ProjectDoc, type RenderPlan, type ShapeRenderLayer, type TextRenderLayer } from "@reel/protocol";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { demuxMp4Video } from "./demux.js";
import { GlCompositor } from "./gl-renderer.js";
import type { ExportFromWorker, ExportStartMessage, ExportToWorker } from "./messages.js";
import { rasterizeShapeLayer, rasterizeTextLayer } from "./text-raster.js";
import { VideoFrameSource } from "./video-source.js";

const scope = self as unknown as DedicatedWorkerGlobalScope;
let canceled = false;

function send(message: ExportFromWorker, transfer?: Transferable[]): void {
  scope.postMessage(message, transfer ?? []);
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

class CanceledError extends Error {}
class ExportFailure extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = "ExportFailure"; }
}

type VideoEncoderLike = VideoEncoder;
type AudioEncoderLike = AudioEncoder;

async function pickVideoConfig(msg: ExportStartMessage): Promise<{ config: VideoEncoderConfig; hardwareAcceleration: string }> {
  const base = {
    width: msg.width,
    height: msg.height,
    bitrate: msg.videoBitrate,
    framerate: msg.fps,
    bitrateMode: "variable" as const,
    latencyMode: "quality" as const,
    avc: { format: "avc" as const },
  };
  // High@L4.2 covers 1080x1920 at 30 and 60 fps; lower profiles are tested as fallbacks.
  const candidates: Array<{ codec: string; hardwareAcceleration: HardwareAcceleration }> = [
    { codec: "avc1.64002a", hardwareAcceleration: "prefer-hardware" },
    { codec: "avc1.64002a", hardwareAcceleration: "no-preference" },
    { codec: "avc1.4d402a", hardwareAcceleration: "prefer-software" },
  ];
  for (const candidate of candidates) {
    const config = { ...base, ...candidate } as VideoEncoderConfig;
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return { config, hardwareAcceleration: candidate.hardwareAcceleration };
    } catch { /* try next candidate */ }
  }
  throw new ExportFailure("export_encoder_unavailable", "No tested H.264 encoder configuration is supported by this browser/GPU");
}

async function pickAudioConfig(msg: ExportStartMessage): Promise<AudioEncoderConfig> {
  if (typeof AudioEncoder === "undefined" || typeof AudioEncoder.isConfigSupported !== "function") throw new ExportFailure("export_encoder_unavailable", "WebCodecs AudioEncoder is unavailable");
  const config: AudioEncoderConfig = { codec: "mp4a.40.2", sampleRate: AUDIO_SAMPLE_RATE, numberOfChannels: 2, bitrate: msg.audioBitrate };
  try {
    const support = await AudioEncoder.isConfigSupported(config);
    if (!support.supported) throw new Error("AAC-LC configuration unsupported");
  } catch (error) {
    throw new ExportFailure("export_encoder_unavailable", `AAC-LC encoding is unavailable in this browser: ${describeError(error)}`);
  }
  return config;
}

interface OpenedMedia {
  sources: Map<string, VideoFrameSource>;
  images: Map<string, ImageBitmap>;
  cleanup: () => void;
}

async function openMedia(msg: ExportStartMessage): Promise<OpenedMedia> {
  const sources = new Map<string, VideoFrameSource>();
  const images = new Map<string, ImageBitmap>();
  const usedVideo = new Set<string>();
  const usedImage = new Set<string>();
  for (const track of msg.doc.tracks) {
    if (track.type !== "video") continue;
    for (const clip of track.clips) {
      if (clip.kind === "video") usedVideo.add(clip.assetId);
      else if (clip.kind === "image") usedImage.add(clip.assetId);
    }
  }
  try {
    for (const assetId of usedVideo) {
      const asset = msg.assets[assetId];
      if (!asset) throw new ExportFailure("missing_asset", `No export media registered for asset ${assetId}`);
      const response = await fetch(asset.masterUrl);
      if (!response.ok) throw new ExportFailure("missing_asset", `Could not download edit master for ${assetId}: HTTP ${response.status}`);
      const video = await demuxMp4Video(await response.arrayBuffer());
      sources.set(assetId, new VideoFrameSource(video, { preferSoftware: false }));
    }
    for (const assetId of usedImage) {
      const asset = msg.assets[assetId];
      if (!asset) throw new ExportFailure("missing_asset", `No export media registered for asset ${assetId}`);
      const response = await fetch(asset.stillUrl ?? asset.masterUrl);
      if (!response.ok) throw new ExportFailure("missing_asset", `Could not download still master for ${assetId}: HTTP ${response.status}`);
      images.set(assetId, await createImageBitmap(await response.blob()));
    }
  } catch (error) {
    for (const s of sources.values()) s.close();
    for (const b of images.values()) b.close();
    if (error instanceof ExportFailure) throw error;
    throw new ExportFailure("media_load_failed", describeError(error));
  }
  return {
    sources, images,
    cleanup: () => { for (const s of sources.values()) s.close(); for (const b of images.values()) b.close(); },
  };
}

async function runExport(msg: ExportStartMessage): Promise<void> {
  canceled = false;
  const started = performance.now();
  let compositor: GlCompositor | null = null;
  let media: OpenedMedia | null = null;
  let videoEncoder: VideoEncoderLike | null = null;
  let audioEncoder: AudioEncoderLike | null = null;
  let fatal: Error | null = null;
  try {
    const totalFrames = msg.doc.durationFrames;
    if (msg.fps !== msg.doc.canvas.fps) throw new ExportFailure("invalid_preset", "Preset frame rate must match project frame rate in v1");
    if (totalFrames < 1 || totalFrames > msg.fps * 60) throw new ExportFailure("invalid_project", "Project duration is outside the 1–60 second export contract");
    send({ type: "progress", progress: { stage: "preparing", framesDone: 0, totalFrames, fpsAverage: 0, etaSeconds: null } });

    const audioConfig = await pickAudioConfig(msg);
    const videoPick = await pickVideoConfig(msg);
    compositor = new GlCompositor(new OffscreenCanvas(msg.width, msg.height));
    media = await openMedia(msg);
    for (const [assetId, bitmap] of media.images) compositor.upload(`image:${assetId}`, bitmap, bitmap.width, bitmap.height, "image");

    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: "avc", width: msg.width, height: msg.height, frameRate: msg.fps },
      audio: { codec: "aac", numberOfChannels: 2, sampleRate: AUDIO_SAMPLE_RATE },
      fastStart: "in-memory",
      firstTimestampBehavior: "strict",
    });
    let encodedAudioChunks = 0;
    let encodedAudioBytes = 0;
    let encodedVideoChunks = 0;
    const audioEncoderRef = new AudioEncoder({
      output: (chunk, meta) => {
        try { muxer.addAudioChunk(chunk, meta); encodedAudioChunks++; encodedAudioBytes += chunk.byteLength; }
        catch (error) { fatal = error instanceof Error ? error : new Error(String(error)); }
      },
      error: (error) => { fatal = new ExportFailure("audio_encode_failed", error.message); },
    });
    audioEncoder = audioEncoderRef;
    audioEncoderRef.configure(audioConfig);

    const videoEncoderRef = new VideoEncoder({
      output: (chunk, meta) => {
        try { muxer.addVideoChunk(chunk, meta); encodedVideoChunks++; }
        catch (error) { fatal = error instanceof Error ? error : new Error(String(error)); }
      },
      error: (error) => { fatal = new ExportFailure("video_encode_failed", error.message); },
    });
    videoEncoder = videoEncoderRef;
    videoEncoderRef.configure(videoPick.config);

    const audioTask = (async () => {
      const left = new Float32Array(msg.audioChannels[0]);
      const right = new Float32Array(msg.audioChannels[1]);
      const totalSamples = Math.min(left.length, right.length);
      const blockFrames = 1024;
      for (let offset = 0; offset < totalSamples; offset += blockFrames) {
        if (fatal) throw fatal;
        if (canceled) throw new CanceledError();
        const planar = new Float32Array(blockFrames * 2);
        const n = Math.min(blockFrames, totalSamples - offset);
        planar.set(left.subarray(offset, offset + n), 0);
        planar.set(right.subarray(offset, offset + n), blockFrames);
        const audioData = new AudioData({
          format: "f32-planar",
          sampleRate: AUDIO_SAMPLE_RATE,
          numberOfFrames: blockFrames,
          numberOfChannels: 2,
          timestamp: Math.round((offset / AUDIO_SAMPLE_RATE) * 1_000_000),
          data: planar,
        });
        try { audioEncoderRef.encode(audioData); } finally { audioData.close(); }
        while (audioEncoderRef.encodeQueueSize >= 8 && !fatal) await new Promise((r) => setTimeout(r, 1));
      }
      await audioEncoderRef.flush();
      if (fatal) throw fatal;
    })();
    // Surface audio setup errors promptly without unhandled rejection noise.
    audioTask.catch(() => undefined);

    const signatures = new Map<string, string>();
    const clipSessions = new Map<string, { assetId: string; source: VideoFrameSource }>();
    let lastReport = performance.now();
    let lastReportFrame = 0;
    send({ type: "progress", progress: { stage: "rendering", framesDone: 0, totalFrames, fpsAverage: 0, etaSeconds: null, encoderResult: { codec: String((videoPick.config as VideoEncoderConfig).codec), hardwareAcceleration: videoPick.hardwareAcceleration } } });

    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      if (canceled) throw new CanceledError();
      if (fatal) throw fatal;
      const plan: RenderPlan = evaluate(msg.doc, frameIndex);
      for (const layer of plan.layers) {
        if (layer.kind === "video") {
          let session = clipSessions.get(layer.clipId);
          if (!session || session.assetId !== layer.assetId) {
            const source = media.sources.get(layer.assetId);
            if (!source) throw new ExportFailure("missing_asset", `Edit master for ${layer.assetId} is not open`);
            session = { assetId: layer.assetId, source };
            clipSessions.set(layer.clipId, session);
          }
          let frame: VideoFrame;
          try { frame = await session.source.getFrame(layer.sourceFrame); }
          catch (error) { throw new ExportFailure("decode_failed", `Frame ${layer.sourceFrame} of ${layer.assetId} could not be decoded: ${describeError(error)}`); }
          try { compositor.upload(`video:${layer.clipId}`, frame, frame.displayWidth, frame.displayHeight, "video"); }
          finally { frame.close(); }
        } else if (layer.kind === "text") {
          const l = layer as TextRenderLayer;
          const signature = JSON.stringify({ text: l.text, style: l.style });
          if (signatures.get(l.clipId) !== signature || !compositor.getTexture(`layer:${l.clipId}`)) {
            compositor.uploadRaster(l.clipId, rasterizeTextLayer(l), "text");
            signatures.set(l.clipId, signature);
          }
        } else if (layer.kind === "shape") {
          const l = layer as ShapeRenderLayer;
          const signature = JSON.stringify({ shape: l.shape, width: l.width, height: l.height, fill: l.fill, cornerRadius: l.cornerRadius });
          if (signatures.get(l.clipId) !== signature || !compositor.getTexture(`layer:${l.clipId}`)) {
            compositor.uploadRaster(l.clipId, rasterizeShapeLayer(l), "shape");
            signatures.set(l.clipId, signature);
          }
        }
      }
      compositor.render(plan);
      const timestamp = Math.round((frameIndex * 1_000_000) / msg.fps);
      const duration = Math.round(1_000_000 / msg.fps);
      const output = new VideoFrame(compositor.canvas as OffscreenCanvas, { timestamp, duration });
      try {
        videoEncoderRef.encode(output, { keyFrame: frameIndex % msg.fps === 0 });
      } finally {
        output.close();
      }
      while (videoEncoderRef.encodeQueueSize >= 4 && !fatal) await new Promise((r) => setTimeout(r, 0));
      const now = performance.now();
      if (now - lastReport >= 250 || frameIndex === totalFrames - 1) {
        const deltaFrames = frameIndex + 1 - lastReportFrame;
        const avg = (frameIndex + 1) / Math.max(0.001, (now - started) / 1000);
        const recent = deltaFrames / Math.max(0.001, (now - lastReport) / 1000);
        const eta = recent > 0.001 ? (totalFrames - frameIndex - 1) / recent : null;
        lastReport = now;
        lastReportFrame = frameIndex + 1;
        send({ type: "progress", progress: { stage: "rendering", framesDone: frameIndex + 1, totalFrames, fpsAverage: avg, etaSeconds: eta, encoderResult: { codec: String((videoPick.config as VideoEncoderConfig).codec), hardwareAcceleration: videoPick.hardwareAcceleration } } });
      }
    }

    send({ type: "progress", progress: { stage: "encoding", framesDone: totalFrames, totalFrames, fpsAverage: totalFrames / Math.max(0.001, (performance.now() - started) / 1000), etaSeconds: null } });
    await videoEncoderRef.flush();
    await audioTask;
    if (fatal) throw fatal;
    if (encodedVideoChunks < 1) throw new ExportFailure("video_encode_failed", "Video encoder produced no chunks");
    if (encodedAudioChunks < 1) throw new ExportFailure("audio_encode_failed", "Audio encoder produced no chunks");
    send({ type: "progress", progress: { stage: "finalizing", framesDone: totalFrames, totalFrames, fpsAverage: totalFrames / Math.max(0.001, (performance.now() - started) / 1000), etaSeconds: null } });
    muxer.finalize();
    const buffer = muxer.target.buffer;
    if (!buffer || buffer.byteLength < 1000) throw new ExportFailure("mux_failed", "Muxer produced an empty MP4");
    send({
      type: "done", buffer, mimeType: "video/mp4", elapsedMs: performance.now() - started, frames: totalFrames,
      audioBytesEncoded: encodedAudioBytes,
      encoderResult: { codec: String((videoPick.config as VideoEncoderConfig).codec), hardwareAcceleration: videoPick.hardwareAcceleration },
    }, [buffer]);
  } catch (error) {
    if (error instanceof CanceledError) send({ type: "canceled" });
    else if (error instanceof ExportFailure) send({ type: "error", code: error.code, message: error.message });
    else send({ type: "error", code: "export_failed", message: describeError(error) });
  } finally {
    try { videoEncoder?.state !== "closed" && videoEncoder?.close(); } catch { /* ignore */ }
    try { audioEncoder?.state !== "closed" && audioEncoder?.close(); } catch { /* ignore */ }
    media?.cleanup();
    try { compositor?.destroy(); } catch { /* ignore */ }
  }
}

scope.onmessage = (event: MessageEvent<ExportToWorker>) => {
  const message = event.data;
  if (message.type === "start") void runExport(message);
  else if (message.type === "cancel") canceled = true;
};

export {};
