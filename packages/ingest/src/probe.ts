import { runCommand } from "./process.js";

export type IngestErrorCode =
  | "corrupt_media"
  | "unsupported_format"
  | "unsupported_color"
  | "unsupported_fps"
  | "no_media_streams"
  | "source_too_long"
  | "ingest_failed";

export class IngestError extends Error {
  constructor(public readonly code: IngestErrorCode, message: string) {
    super(message);
    this.name = "IngestError";
  }
}

export interface ProbeInfo {
  kind: "video" | "image" | "audio";
  formatName: string;
  durationSeconds: number;
  width?: number;
  height?: number;
  fps?: number;
  fpsRational?: string;
  videoCodec?: string;
  pixFmt?: string;
  audioCodec?: string;
  hasAudio: boolean;
  audioChannels?: number;
  audioSampleRate?: number;
  rotation?: number;
  isHdr: boolean;
  colorTransfer?: string;
  colorPrimaries?: string;
  bitDepth?: number;
}

interface RawStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  nb_frames?: string;
  duration?: string;
  channels?: number;
  sample_rate?: string;
  color_transfer?: string;
  color_primaries?: string;
  bits_per_raw_sample?: string;
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number }>;
  disposition?: { attached_pic?: number };
}

const IMAGE_CODECS = new Set(["mjpeg", "png", "webp", "bmp", "tiff"]);
const VIDEO_CODECS = new Set(["h264", "hevc"]);
const HDR_TRANSFERS = new Set(["smpte2084", "arib-std-b67"]);
export const MAX_SOURCE_SECONDS = 600;

function parseRational(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const [n, d] = value.split("/").map(Number);
  if (!n || !d || !Number.isFinite(n) || !Number.isFinite(d)) return undefined;
  return n / d;
}

function parseRotation(stream: RawStream): number | undefined {
  const side = stream.side_data_list?.find((s) => typeof s.rotation === "number")?.rotation;
  if (typeof side === "number") return Math.round(side);
  const tag = stream.tags?.rotate;
  if (tag !== undefined && Number.isFinite(Number(tag))) return Math.round(Number(tag));
  return undefined;
}

export async function probeMedia(inputPath: string): Promise<ProbeInfo> {
  let stdout: Buffer;
  try {
    const res = await runCommand("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", inputPath]);
    stdout = res.stdout;
  } catch (error) {
    throw new IngestError("corrupt_media", `Could not read media: ${error instanceof Error ? error.message : String(error)}`);
  }
  let parsed: { format?: { format_name?: string; duration?: string }; streams?: RawStream[] };
  try { parsed = JSON.parse(stdout.toString("utf8")); } catch { throw new IngestError("corrupt_media", "Probe did not return valid JSON"); }
  const formatName = parsed.format?.format_name ?? "";
  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
  const audio = streams.find((s) => s.codec_type === "audio");
  if (!video && !audio) throw new IngestError("no_media_streams", "The file contains no usable video, image, or audio stream");

  if (video && IMAGE_CODECS.has(video.codec_name ?? "") && (!parsed.format?.duration || Number(parsed.format.duration) <= 0.05)) {
    if (!video.width || !video.height) throw new IngestError("corrupt_media", "Image dimensions are missing");
    const bitDepth = Number(video.bits_per_raw_sample ?? (video.pix_fmt?.includes("16") ? 16 : 8)) || 8;
    return { kind: "image", formatName, durationSeconds: 0, width: video.width, height: video.height, videoCodec: video.codec_name, pixFmt: video.pix_fmt, hasAudio: false, isHdr: false, bitDepth };
  }

  let isHdr = false;
  let rotation: number | undefined;
  let fps: number | undefined;
  let fpsRational: string | undefined;
  let bitDepth: number | undefined;
  if (video) {
    if (!VIDEO_CODECS.has(video.codec_name ?? "")) throw new IngestError("unsupported_format", `Video codec ${video.codec_name ?? "unknown"} is not supported in v1`);
    if (!video.width || !video.height) throw new IngestError("corrupt_media", "Video dimensions are missing");
    isHdr = HDR_TRANSFERS.has(video.color_transfer ?? "") || video.color_primaries === "bt2020" || (video.pix_fmt ?? "").includes("10") || (video.pix_fmt ?? "").includes("12");
    if (isHdr) throw new IngestError("unsupported_color", "HDR, 10-bit, and wide-gamut inputs are not supported in v1; export an 8-bit SDR file");
    fpsRational = video.avg_frame_rate && video.avg_frame_rate !== "0/0" ? video.avg_frame_rate : video.r_frame_rate;
    fps = parseRational(fpsRational);
    if (!fps || !Number.isFinite(fps)) throw new IngestError("corrupt_media", "Could not determine source frame rate");
    if (fps > 60.5) throw new IngestError("unsupported_fps", `Source frame rate ${fps.toFixed(2)} fps exceeds the 60 fps limit`);
    rotation = parseRotation(video);
    bitDepth = /p10|p12|p16/.test(video.pix_fmt ?? "") ? 10 : 8;
  }
  const duration = Number(parsed.format?.duration ?? video?.duration ?? audio?.duration ?? 0);
  if (!(duration > 0) || !Number.isFinite(duration)) throw new IngestError("corrupt_media", "Media duration is missing or invalid");
  if (duration > MAX_SOURCE_SECONDS) throw new IngestError("source_too_long", `Source is longer than the ${MAX_SOURCE_SECONDS / 60} minute v1 limit`);
  const kind: ProbeInfo["kind"] = video ? "video" : "audio";
  return {
    kind,
    formatName,
    durationSeconds: duration,
    ...(video ? { width: video.width!, height: video.height!, fps: fps!, fpsRational: fpsRational!, videoCodec: video.codec_name!, ...(video.pix_fmt ? { pixFmt: video.pix_fmt } : {}) } : {}),
    hasAudio: Boolean(audio),
    ...(audio ? { audioCodec: audio.codec_name, audioChannels: audio.channels, audioSampleRate: audio.sample_rate ? Number(audio.sample_rate) : undefined } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    isHdr: false,
    ...(bitDepth ? { bitDepth } : {}),
    ...(video?.color_transfer ? { colorTransfer: video.color_transfer } : {}),
    ...(video?.color_primaries ? { colorPrimaries: video.color_primaries } : {}),
  };
}
