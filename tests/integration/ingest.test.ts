import { access, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computePeaks, decodePeaks, encodePeaks, ingestAsset, IngestError, probeMedia, readManifest, type IngestManifest } from "@reel/ingest";

const fixtures = resolve("artifacts/fixtures");
const outRoot = resolve("artifacts/test-ingest");
const manifests: Record<string, IngestManifest> = {};

async function ingest(name: string, file: string, extra: { masterPreset?: string } = {}) {
  const outputDir = join(outRoot, name);
  await rm(outputDir, { recursive: true, force: true });
  const stages: string[] = [];
  const m = await ingestAsset({ inputPath: join(fixtures, file), outputDir, assetId: `ast_${name}`, workspaceId: "ws_test", displayName: file, masterPreset: "veryfast", ...extra, onProgress: (p) => stages.push(p.stage) });
  expect(stages[0]).toBe("probing");
  expect(stages.at(-1)).toBe("done");
  expect(await readManifest(outputDir)).toEqual(m);
  manifests[name] = m;
  return m;
}

async function fileExists(path: string): Promise<boolean> {
  try { await access(path); return true; } catch { return false; }
}

async function probeStreams(path: string) {
  const { stdout } = await import("@reel/ingest").then((m) => m.runCommand("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", path]));
  return JSON.parse(stdout.toString("utf8")) as { streams: Array<Record<string, unknown>>; format: Record<string, unknown> };
}

beforeAll(async () => {
  for (const f of ["portrait-30.mp4", "portrait-60.mp4", "landscape-silent.mp4", "hevc-8bit.mp4", "music.m4a", "still.png"]) {
    if (!(await fileExists(join(fixtures, f)))) throw new Error(`Missing fixture ${f}; run pnpm fixtures:generate first`);
  }
  await ingest("portrait30", "portrait-30.mp4");
  await ingest("portrait60", "portrait-60.mp4");
  await ingest("landscapeSilent", "landscape-silent.mp4");
  await ingest("hevc8", "hevc-8bit.mp4");
  await ingest("music", "music.m4a");
  await ingest("still", "still.png");
}, 180_000);

afterAll(async () => {
  // Artifacts remain available for inspection and the browser spike.
});

describe("probe validation", () => {
  it("reads phone-style input metadata including rotation/rate", async () => {
    const p = await probeMedia(join(fixtures, "portrait-30.mp4"));
    expect(p).toMatchObject({ kind: "video", width: 540, height: 960, hasAudio: true, videoCodec: "h264" });
    expect(p.fps).toBeCloseTo(30, 3);
    expect(p.durationSeconds).toBeGreaterThan(2.9);
    expect(p.durationSeconds).toBeLessThan(3.2);
  });
  it("classifies audio-only and still images", async () => {
    expect(await probeMedia(join(fixtures, "music.m4a"))).toMatchObject({ kind: "audio", hasAudio: true });
    expect(await probeMedia(join(fixtures, "still.png"))).toMatchObject({ kind: "image", width: 360, height: 640 });
  });
  it("returns a typed error for corrupt media", async () => {
    const bogus = join(outRoot, "bogus.mp4");
    await import("node:fs/promises").then((fs) => fs.mkdir(outRoot, { recursive: true }).then(() => fs.writeFile(bogus, "not a real video")));
    await expect(probeMedia(bogus)).rejects.toMatchObject({ code: "corrupt_media" });
  });
});

describe("ingest derivatives", () => {
  it("normalizes a 30 fps source to an exact 60 fps 180-frame master, proxy, and synced audio", async () => {
    const m = manifests.portrait30!;
    expect(m).toMatchObject({ status: "ready", kind: "video", masterFrames: 180, audioSamples: 144_000, durationSeconds: 3, pipelineVersion: "ingest-v1" });
    expect(m.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(m.bytes).toBeGreaterThan(1000);
    const dir = join(outRoot, "portrait30", "ingest-v1");
    expect(await fileExists(join(dir, "render.mp4"))).toBe(true);
    expect(await fileExists(join(dir, "preview.mp4"))).toBe(true);
    expect(await fileExists(join(dir, "audio-master.flac"))).toBe(true);
    expect(await fileExists(join(dir, "audio-preview.m4a"))).toBe(true);
    expect(await fileExists(join(dir, "peaks.bin"))).toBe(true);
    expect(await fileExists(join(dir, "poster.webp"))).toBe(true);
    expect(await fileExists(join(dir, "filmstrip", "0000.webp"))).toBe(true);
    const master = await probeStreams(join(dir, "render.mp4"));
    expect(master.streams.filter((s) => s.codec_type === "audio")).toHaveLength(0);
    expect(master.streams[0]).toMatchObject({ codec_name: "h264", codec_type: "video", pix_fmt: "yuv420p", width: 540, height: 960, avg_frame_rate: "60/1" });
    const proxy = await probeStreams(join(dir, "preview.mp4"));
    expect(proxy.streams.filter((s) => s.codec_type === "audio")).toHaveLength(0);
    expect(proxy.streams[0]).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", avg_frame_rate: "60/1" });
    const audioMaster = await probeStreams(join(dir, "audio-master.flac"));
    expect(audioMaster.streams[0]).toMatchObject({ codec_name: "flac", codec_type: "audio", sample_rate: "48000", channels: 2 });
    const audioPreview = await probeStreams(join(dir, "audio-preview.m4a"));
    expect(audioPreview.streams[0]).toMatchObject({ codec_name: "aac", codec_type: "audio", sample_rate: "48000", channels: 2 });
    expect(m.conformPlan).toMatchObject({ targetFps: 60, masterMaxEdge: 3840, proxyMaxEdge: 960, rotationHandling: "auto-rotate-baked" });
  });

  it("handles 60 fps, landscape, and 8-bit HEVC sources without audio leakage", async () => {
    expect(manifests.portrait60).toMatchObject({ masterFrames: 120, audioSamples: 96_000 });
    const landscape = manifests.landscapeSilent!;
    expect(landscape).toMatchObject({ masterFrames: 120, audioSamples: null });
    expect(landscape.derivatives.audioMaster).toBeUndefined();
    const master = await probeStreams(join(outRoot, "landscapeSilent", "ingest-v1", "render.mp4"));
    expect(master.streams[0]).toMatchObject({ width: 960, height: 540, avg_frame_rate: "60/1" });
    expect(manifests.hevc8).toMatchObject({ masterFrames: 60, audioSamples: null });
    expect(manifests.hevc8!.probe.videoCodec).toBe("hevc");
    const hevcMaster = await probeStreams(join(outRoot, "hevc8", "ingest-v1", "render.mp4"));
    expect(hevcMaster.streams[0]).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", avg_frame_rate: "60/1" });
  });

  it("creates audio-only and still-image derivative sets", async () => {
    const music = manifests.music!;
    expect(music).toMatchObject({ kind: "audio", masterFrames: null, audioSamples: 192_000, durationSeconds: 4 });
    expect(music.derivatives.renderMaster).toBeUndefined();
    expect(music.derivatives.audioMaster).toBe("ingest-v1/audio-master.flac");
    const musicDir = join(outRoot, "music", "ingest-v1");
    expect(await fileExists(join(musicDir, "audio-master.flac"))).toBe(true);
    const still = manifests.still!;
    expect(still).toMatchObject({ kind: "image", masterFrames: null, audioSamples: null });
    expect(still.derivatives.stillMaster).toBe("ingest-v1/still.webp");
    expect(await fileExists(join(outRoot, "still", "ingest-v1", "still.webp"))).toBe(true);
    expect(await fileExists(join(outRoot, "still", "ingest-v1", "render.mp4"))).toBe(false);
  });

  it("writes a decodable multi-resolution waveform peak pyramid from the real audio master", async () => {
    const m = manifests.portrait30!;
    const peaks = decodePeaks(await readFile(join(outRoot, "portrait30", "ingest-v1", "peaks.bin")));
    expect(peaks).toMatchObject({ sampleRate: 48000, channels: 2, binsPerSecond: 100 });
    expect(peaks.levels.map((l) => l.bins)).toEqual([300, 150, 75, 38]);
    for (const level of peaks.levels) {
      expect(level.min).toHaveLength(level.bins);
      expect(level.max).toHaveLength(level.bins);
      const maxRms = Math.max(...level.rms);
      expect(maxRms).toBeGreaterThan(0.01);
      for (let i = 0; i < level.bins; i++) {
        expect(level.min[i]!).toBeLessThanOrEqual(level.rms[i]!);
        expect(level.max[i]!).toBeGreaterThanOrEqual(level.rms[i]!);
        expect(level.max[i]!).toBeLessThanOrEqual(1);
        expect(level.min[i]!).toBeGreaterThanOrEqual(-1);
      }
    }
    expect(m.audioSamples).toBe(144_000);
  });

  it("round-trips synthetic peaks and leaves no staging directory after a bad input", async () => {
    const pcm = new Float32Array(4800 * 2);
    for (let i = 0; i < 4800; i++) { pcm[i * 2] = Math.sin((i / 48000) * 2 * Math.PI * 440) * 0.5; pcm[i * 2 + 1] = pcm[i * 2]!; }
    const decoded = decodePeaks(encodePeaks(computePeaks(pcm, 2, 48000)));
    expect(decoded.levels[0]!.bins).toBe(10);
    expect(decoded.levels[0]!.bins).toBe(10);
    expect(decoded.levels[0]!.max[0]).toBeGreaterThan(0);
    const badDir = join(outRoot, "bad");
    await expect(ingestAsset({ inputPath: join(outRoot, "does-not-exist.mp4"), outputDir: badDir, assetId: "bad", workspaceId: "ws", displayName: "bad" })).rejects.toBeInstanceOf(IngestError);
    expect(await fileExists(join(badDir, "asset-manifest.json"))).toBe(false);
  });
});
