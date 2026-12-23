import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { computePeaks, encodePeaks } from "./peaks.js";
import { CommandError, runCommand, runFfmpeg, type ProgressUpdate } from "./process.js";
import { IngestError, probeMedia, type ProbeInfo } from "./probe.js";

export const INGEST_PIPELINE_VERSION = "ingest-v1";
export const MASTER_FPS = 60;
export const AUDIO_RATE = 48_000;

export type IngestStage = "probing" | "preview" | "audio" | "peaks" | "thumbnails" | "master" | "validating" | "done";
export interface IngestProgress {
  stage: IngestStage;
  fraction?: number;
  detail?: string;
}

/** Decisions shared by master and proxy so frame selection, orientation, and audio align. */
export interface ConformPlan {
  version: 1;
  targetFps: 60;
  sourceFps?: number;
  sourceRotation?: number;
  sourceWidth?: number;
  sourceHeight?: number;
  masterMaxEdge: 3840;
  proxyMaxEdge: 960;
  rotationHandling: "auto-rotate-baked";
  lowRateConform: "frame-duplication-by-fps-filter";
  audio: { sampleRate: 48000; channels: 2; masterCodec: "flac"; previewCodec: "aac-lc" };
}

export function createConformPlan(probe: ProbeInfo): ConformPlan {
  return {
    version: 1,
    targetFps: 60,
    ...(probe.fps !== undefined ? { sourceFps: probe.fps } : {}),
    ...(probe.rotation !== undefined ? { sourceRotation: probe.rotation } : {}),
    ...(probe.width !== undefined ? { sourceWidth: probe.width } : {}),
    ...(probe.height !== undefined ? { sourceHeight: probe.height } : {}),
    masterMaxEdge: 3840,
    proxyMaxEdge: 960,
    rotationHandling: "auto-rotate-baked",
    lowRateConform: "frame-duplication-by-fps-filter",
    audio: { sampleRate: 48000, channels: 2, masterCodec: "flac", previewCodec: "aac-lc" },
  };
}

export interface IngestOptions {
  inputPath: string;
  outputDir: string;
  assetId: string;
  workspaceId: string;
  displayName: string;
  onProgress?: (progress: IngestProgress) => void;
  /** Test/operations tuning; defaults are production starting points. */
  masterPreset?: string;
  masterCrf?: number;
}

export interface IngestDerivatives {
  original: string;
  renderMaster?: string;
  previewProxy?: string;
  audioMaster?: string;
  audioPreview?: string;
  peaks?: string;
  poster?: string;
  filmstripPrefix?: string;
  stillMaster?: string;
}

export interface IngestManifest {
  assetId: string;
  workspaceId: string;
  kind: ProbeInfo["kind"];
  displayName: string;
  status: "ready";
  errorCode: null;
  errorMessage: null;
  sha256: string;
  bytes: number;
  probe: ProbeInfo;
  conformPlan: ConformPlan;
  derivatives: IngestDerivatives;
  pipelineVersion: string;
  masterFrames: number | null;
  audioSamples: number | null;
  durationSeconds: number;
  filmstripFrames?: number;
}

function signal(onProgress: IngestOptions["onProgress"], stage: IngestStage, fraction?: number, detail?: string) {
  onProgress?.({ stage, ...(fraction !== undefined ? { fraction } : {}), ...(detail ? { detail } : {}) });
}

function videoFilter(maxEdge: number, extra = ""): string {
  const scale = `scale=w='min(${maxEdge},iw)':h='min(${maxEdge},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;
  return `fps=60,${scale},format=yuv420p${extra ? "," + extra : ""}`;
}

function progressFraction(durationSeconds: number) {
  return (u: ProgressUpdate) => (u.outTimeUs && durationSeconds > 0 ? Math.min(1, u.outTimeUs / 1_000_000 / durationSeconds) : undefined);
}

async function hashFile(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash("sha256");
  let bytes = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on("data", (chunk) => { bytes += chunk.length; hash.update(chunk); });
    stream.on("end", () => resolve());
    stream.on("error", reject);
  });
  return { sha256: hash.digest("hex"), bytes };
}

async function probeFrameCount(path: string): Promise<number> {
  const { stdout } = await runCommand("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "default=noprint_wrappers=1:nokey=1", path]);
  const count = Number(stdout.toString("utf8").trim());
  if (!Number.isInteger(count) || count <= 0) throw new IngestError("ingest_failed", "Derivative validation could not count video frames");
  return count;
}

async function probeOutputVideo(path: string): Promise<{ width: number; height: number; fps: number; codec: string; pixFmt: string; hasAudio: boolean }> {
  const { stdout } = await runCommand("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", path]);
  const parsed = JSON.parse(stdout.toString("utf8")) as { streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string; avg_frame_rate?: string }> };
  const streams = parsed.streams ?? [];
  if (streams.some((s) => s.codec_type === "audio")) throw new Error(`Derivative ${path} unexpectedly contains audio`);
  const v = streams.find((s) => s.codec_type === "video");
  if (!v?.width || !v?.height || !v.codec_name || !v.pix_fmt) throw new Error(`Derivative ${path} has no readable video stream`);
  const [n, d] = (v.avg_frame_rate ?? "0/0").split("/").map(Number);
  const fps = n && d ? n / d : 0;
  return { width: v.width, height: v.height, fps, codec: v.codec_name, pixFmt: v.pix_fmt, hasAudio: false };
}

function x264ColorArgs(): string[] {
  return ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
}

async function transcodeMaster(input: string, output: string, opts: IngestOptions, onProgress?: (u: ProgressUpdate) => void): Promise<void> {
  await runFfmpeg([
    "-i", input,
    "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", videoFilter(3840), "-r", "60", "-fps_mode", "cfr",
    "-c:v", "libx264", "-preset", opts.masterPreset ?? "medium", "-crf", String(opts.masterCrf ?? 17), "-profile:v", "high",
    "-g", "60", "-keyint_min", "60", "-bf", "0", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
    ...x264ColorArgs(), "-movflags", "+faststart", output,
  ], onProgress);
}

async function transcodeProxy(input: string, output: string, onProgress?: (u: ProgressUpdate) => void): Promise<void> {
  await runFfmpeg([
    "-i", input,
    "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", videoFilter(960), "-r", "60", "-fps_mode", "cfr",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-maxrate", "4M", "-bufsize", "8M", "-profile:v", "main",
    "-g", "30", "-keyint_min", "30", "-bf", "0", "-sc_threshold", "0", "-x264-params", "scenecut=0:open-gop=0", "-tune", "zerolatency",
    "-pix_fmt", "yuv420p", ...x264ColorArgs(), "-movflags", "+faststart", output,
  ], onProgress);
}

async function extractAudioMaster(input: string, output: string, onProgress?: (u: ProgressUpdate) => void): Promise<void> {
  await runFfmpeg([
    "-i", input, "-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1",
    "-af", "aresample=48000:async=1:first_pts=0,aformat=sample_rates=48000:channel_layouts=stereo",
    "-c:a", "flac", "-sample_fmt", "s32", "-ar", "48000", "-ac", "2", output,
  ], onProgress);
}

async function encodePreviewAudio(master: string, output: string, onProgress?: (u: ProgressUpdate) => void): Promise<void> {
  await runFfmpeg(["-i", master, "-vn", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", output], onProgress);
}

async function extractPcmSamples(master: string): Promise<Float32Array> {
  const result = await runCommand("ffmpeg", ["-v", "error", "-nostdin", "-i", master, "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "2", "-ar", "48000", "pipe:1"], { maxStdoutBytes: 512 * 1024 * 1024 });
  const { stdout } = result;
  const aligned = Buffer.from(stdout);
  return new Float32Array(aligned.buffer, aligned.byteOffset, Math.floor(aligned.byteLength / 4));
}

async function makeThumbnail(input: string, output: string, opts: { time?: number; height: number; quality: number }): Promise<void> {
  await runFfmpeg([
    ...(opts.time !== undefined ? ["-ss", String(opts.time)] : []),
    "-i", input, "-frames:v", "1", "-an", "-vf", `scale=-2:${opts.height}`, "-c:v", "libwebp", "-quality", String(opts.quality), output,
  ]);
}

async function makeFilmstrip(input: string, outDir: string, durationSeconds: number): Promise<number> {
  await mkdir(outDir, { recursive: true });
  const max = Math.max(1, Math.ceil(durationSeconds));
  await runFfmpeg(["-i", input, "-an", "-vf", "fps=1,scale=-2:160", "-frames:v", String(max), "-c:v", "libwebp", "-quality", "75", "-start_number", "0", join(outDir, "%04d.webp")]);
  return max;
}

/**
 * Local, idempotent ingest prototype. All output is written to a private staging
 * directory and promoted atomically; a failed run never publishes partial
 * derivatives or a ready manifest.
 */
export async function ingestAsset(opts: IngestOptions): Promise<IngestManifest> {
  const { inputPath, outputDir, assetId, workspaceId, displayName } = opts;
  const staging = join(outputDir, `.staging-${process.pid}-${Date.now().toString(36)}`);
  const finalDir = join(outputDir, INGEST_PIPELINE_VERSION);
  const p = (rel: string) => join(staging, rel);
  let promoted = false;
  try {
    signal(opts.onProgress, "probing");
    const probe = await probeMedia(inputPath);
    const conformPlan = createConformPlan(probe);
    const { sha256, bytes } = await hashFile(inputPath);
    await mkdir(staging, { recursive: true });
    const derivatives: IngestDerivatives = { original: "original" };
    let masterFrames: number | null = null;
    let audioSamples: number | null = null;
    let filmstripFrames: number | undefined;
    let durationSeconds = probe.durationSeconds;

    if (probe.kind === "video") {
      const preview = p("preview.mp4");
      const master = p("render.mp4");
      const previewProgress = progressFraction(probe.durationSeconds);
      const masterProgress = progressFraction(probe.durationSeconds);

      signal(opts.onProgress, "preview", 0, "Transcoding low-resolution proxy from original");
      await transcodeProxy(inputPath, preview, (u) => signal(opts.onProgress, "preview", previewProgress(u)));
      derivatives.previewProxy = `${INGEST_PIPELINE_VERSION}/preview.mp4`;

      if (probe.hasAudio) {
        signal(opts.onProgress, "audio", 0, "Normalizing 48 kHz stereo audio master");
        await extractAudioMaster(inputPath, p("audio-master.flac"), (u) => signal(opts.onProgress, "audio", progressFraction(probe.durationSeconds)(u)));
        derivatives.audioMaster = `${INGEST_PIPELINE_VERSION}/audio-master.flac`;
        signal(opts.onProgress, "audio", 0.65, "Encoding preview audio");
        await encodePreviewAudio(p("audio-master.flac"), p("audio-preview.m4a"), (u) => signal(opts.onProgress, "audio", 0.65 + 0.25 * (progressFraction(probe.durationSeconds)(u) ?? 0)));
        derivatives.audioPreview = `${INGEST_PIPELINE_VERSION}/audio-preview.m4a`;
        signal(opts.onProgress, "peaks", 0, "Decoding PCM for waveform peaks");
        const pcm = await extractPcmSamples(p("audio-master.flac"));
        if (pcm.length < 2) throw new IngestError("ingest_failed", "Decoded audio is empty");
        audioSamples = pcm.length / 2;
        const peaks = computePeaks(pcm, 2, AUDIO_RATE);
        await writeFile(p("peaks.bin"), encodePeaks(peaks));
        derivatives.peaks = `${INGEST_PIPELINE_VERSION}/peaks.bin`;
        durationSeconds = Math.min(probe.durationSeconds, audioSamples / AUDIO_RATE);
      }

      signal(opts.onProgress, "thumbnails", 0, "Extracting poster and filmstrip");
      await makeThumbnail(preview, p("poster.webp"), { time: Math.min(0.1, durationSeconds / 2), height: 480, quality: 82 });
      derivatives.poster = `${INGEST_PIPELINE_VERSION}/poster.webp`;
      filmstripFrames = await makeFilmstrip(preview, p("filmstrip"), durationSeconds);
      derivatives.filmstripPrefix = `${INGEST_PIPELINE_VERSION}/filmstrip/`;

      signal(opts.onProgress, "master", 0, `Transcoding 60 fps edit master (${opts.masterPreset ?? "medium"} / CRF ${opts.masterCrf ?? 17})`);
      await transcodeMaster(inputPath, master, opts, (u) => signal(opts.onProgress, "master", masterProgress(u)));
      derivatives.renderMaster = `${INGEST_PIPELINE_VERSION}/render.mp4`;

      signal(opts.onProgress, "validating", 0, "Verifying edit master and proxy");
      const masterInfo = await probeOutputVideo(master);
      const previewInfo = await probeOutputVideo(preview);
      if (masterInfo.codec !== "h264" || masterInfo.pixFmt !== "yuv420p" || Math.abs(masterInfo.fps - 60) > 0.01) throw new IngestError("ingest_failed", `Edit master failed validation: ${JSON.stringify(masterInfo)}`);
      if (previewInfo.codec !== "h264" || previewInfo.pixFmt !== "yuv420p" || Math.abs(previewInfo.fps - 60) > 0.01) throw new IngestError("ingest_failed", `Preview proxy failed validation: ${JSON.stringify(previewInfo)}`);
      if (Math.max(previewInfo.width, previewInfo.height) > 960) throw new IngestError("ingest_failed", "Preview proxy exceeds 960 px maximum edge");
      masterFrames = await probeFrameCount(master);
      const previewFrames = await probeFrameCount(preview);
      if (masterFrames !== previewFrames) throw new IngestError("ingest_failed", `Preview/master frame count mismatch: ${previewFrames} vs ${masterFrames}`);
      durationSeconds = masterFrames / 60;
    } else if (probe.kind === "image") {
      signal(opts.onProgress, "thumbnails", 0, "Normalizing still image master");
      await runFfmpeg(["-i", inputPath, "-frames:v", "1", "-vf", "scale=w='min(3840,iw)':h='min(3840,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", "-c:v", "libwebp", "-quality", "95", p("still.webp")]);
      derivatives.stillMaster = `${INGEST_PIPELINE_VERSION}/still.webp`;
      derivatives.poster = derivatives.stillMaster;
      durationSeconds = 0;
    } else {
      if (!probe.hasAudio) throw new IngestError("no_media_streams", "Audio-only input has no audio stream");
      signal(opts.onProgress, "audio", 0, "Normalizing audio master");
      await extractAudioMaster(inputPath, p("audio-master.flac"), (u) => signal(opts.onProgress, "audio", progressFraction(probe.durationSeconds)(u)));
      derivatives.audioMaster = `${INGEST_PIPELINE_VERSION}/audio-master.flac`;
      await encodePreviewAudio(p("audio-master.flac"), p("audio-preview.m4a"), (u) => signal(opts.onProgress, "audio", 0.65 + 0.25 * (progressFraction(probe.durationSeconds)(u) ?? 0)));
      derivatives.audioPreview = `${INGEST_PIPELINE_VERSION}/audio-preview.m4a`;
      const pcm = await extractPcmSamples(p("audio-master.flac"));
      if (pcm.length < 2) throw new IngestError("ingest_failed", "Decoded audio is empty");
      audioSamples = pcm.length / 2;
      await writeFile(p("peaks.bin"), encodePeaks(computePeaks(pcm, 2, AUDIO_RATE)));
      derivatives.peaks = `${INGEST_PIPELINE_VERSION}/peaks.bin`;
      durationSeconds = audioSamples / AUDIO_RATE;
    }

    const manifest: IngestManifest = {
      assetId, workspaceId, kind: probe.kind, displayName, status: "ready", errorCode: null, errorMessage: null,
      sha256, bytes, probe, conformPlan, derivatives, pipelineVersion: INGEST_PIPELINE_VERSION,
      masterFrames, audioSamples, durationSeconds: Number(durationSeconds.toFixed(6)),
      ...(filmstripFrames !== undefined ? { filmstripFrames } : {}),
    };
    await mkdir(outputDir, { recursive: true });
    await rm(finalDir, { recursive: true, force: true });
    await rename(staging, finalDir);
    promoted = true;
    await writeFile(join(outputDir, "asset-manifest.json"), JSON.stringify(manifest, null, 2));
    signal(opts.onProgress, "done", 1);
    return manifest;
  } catch (error) {
    if (!promoted) await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    if (error instanceof IngestError) throw error;
    if (error instanceof CommandError) throw new IngestError("ingest_failed", `${error.command} failed: ${error.result.stderr.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}`);
    throw new IngestError("ingest_failed", error instanceof Error ? error.message : String(error));
  }
}

export async function readManifest(outputDir: string): Promise<IngestManifest> {
  return JSON.parse(await readFile(join(outputDir, "asset-manifest.json"), "utf8")) as IngestManifest;
}
