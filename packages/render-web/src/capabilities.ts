export interface EncoderCapability {
  supported: boolean;
  codec?: string;
  hardwareAcceleration?: string;
  detail?: string;
}

export interface CapabilityReport {
  browser: string;
  crossOriginIsolated: boolean;
  secureContext: boolean;
  webCodecs: { videoDecoder: boolean; videoEncoder: boolean; audioEncoder: boolean; audioData: boolean };
  webgl2: boolean;
  offscreenCanvas: boolean;
  fileSystemAccess: boolean;
  storageEstimateBytes: number | null;
  h264: Record<"1080p30" | "1080p60", EncoderCapability>;
  aac: EncoderCapability;
}

async function probeVideo(width: number, height: number, fps: number, bitrate: number): Promise<EncoderCapability> {
  if (typeof VideoEncoder === "undefined") return { supported: false, detail: "VideoEncoder is unavailable" };
  const candidates: Array<{ codec: string; hardwareAcceleration: HardwareAcceleration }> = [
    { codec: "avc1.64002a", hardwareAcceleration: "prefer-hardware" },
    { codec: "avc1.64002a", hardwareAcceleration: "no-preference" },
    { codec: "avc1.4d402a", hardwareAcceleration: "prefer-software" },
  ];
  const failures: string[] = [];
  for (const candidate of candidates) {
    const config = { width, height, bitrate, framerate: fps, bitrateMode: "variable", latencyMode: "quality", avc: { format: "avc" }, ...candidate } as VideoEncoderConfig;
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return { supported: true, codec: candidate.codec, hardwareAcceleration: candidate.hardwareAcceleration };
      failures.push(`${candidate.codec}/${candidate.hardwareAcceleration}: unsupported`);
    } catch (error) {
      failures.push(`${candidate.codec}/${candidate.hardwareAcceleration}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { supported: false, detail: failures.join("; ") };
}

async function probeAac(): Promise<EncoderCapability> {
  if (typeof AudioEncoder === "undefined") return { supported: false, detail: "AudioEncoder is unavailable" };
  try {
    const support = await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: 48_000, numberOfChannels: 2, bitrate: 192_000 });
    return support.supported ? { supported: true, codec: "mp4a.40.2" } : { supported: false, detail: "AAC-LC 48 kHz stereo unsupported" };
  } catch (error) {
    return { supported: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** Static configuration probe. Final export still exercises real encoders and reports failures. */
export async function probeCapabilities(): Promise<CapabilityReport> {
  let webgl2 = false;
  try {
    const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(8, 8) : document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    webgl2 = Boolean(gl);
    if (gl && "loseContext" in gl) (gl as WebGL2RenderingContext).getExtension("WEBGL_lose_context")?.loseContext();
  } catch { webgl2 = false; }
  let storageEstimateBytes: number | null = null;
  try { storageEstimateBytes = (await navigator.storage?.estimate())?.quota ?? null; } catch { /* optional */ }
  return {
    browser: navigator.userAgent,
    crossOriginIsolated: globalThis.crossOriginIsolated ?? false,
    secureContext: window.isSecureContext,
    webCodecs: {
      videoDecoder: typeof VideoDecoder !== "undefined",
      videoEncoder: typeof VideoEncoder !== "undefined",
      audioEncoder: typeof AudioEncoder !== "undefined",
      audioData: typeof AudioData !== "undefined",
    },
    webgl2,
    offscreenCanvas: typeof OffscreenCanvas !== "undefined",
    fileSystemAccess: "showSaveFilePicker" in window,
    storageEstimateBytes,
    h264: { "1080p30": await probeVideo(1080, 1920, 30, 10_000_000), "1080p60": await probeVideo(1080, 1920, 60, 16_000_000) },
    aac: await probeAac(),
  };
}
