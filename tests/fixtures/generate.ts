import { access, mkdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runCommand } from "@reel/ingest";

const outDir = resolve(process.cwd(), "artifacts/fixtures");
await mkdir(outDir, { recursive: true });

const exists = async (path: string) => { try { await access(path); return (await stat(path)).size > 0; } catch { return false; } };

async function ff(args: string[]): Promise<void> {
  await runCommand("ffmpeg", ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", ...args]);
}

async function ensure(name: string, build: () => Promise<void>): Promise<void> {
  const path = join(outDir, name);
  if (await exists(path)) { console.log(`✓ ${name} (${(await stat(path)).size} bytes)`); return; }
  const started = performance.now();
  await build();
  console.log(`+ ${name} (${(await stat(path)).size} bytes, ${Math.round(performance.now() - started)} ms)`);
}

await ensure("portrait-30.mp4", () => ff([
  "-f", "lavfi", "-i", "testsrc2=size=540x960:rate=30:duration=3",
  "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=3",
  "-filter_complex", "[1:a]volume=0.25,pan=stereo|c0=c0|c1=c0[a]",
  "-map", "0:v:0", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-r", "30",
  "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-shortest", "-movflags", "+faststart", join(outDir, "portrait-30.mp4"),
]));

await ensure("portrait-60.mp4", () => ff([
  "-f", "lavfi", "-i", "testsrc=size=540x960:rate=60:duration=2",
  "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=2",
  "-filter_complex", "[1:a]volume=0.2,pan=stereo|c0=c0|c1=c0[a]",
  "-map", "0:v:0", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-r", "60",
  "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", join(outDir, "portrait-60.mp4"),
]));

await ensure("landscape-silent.mp4", () => ff([
  "-f", "lavfi", "-i", "testsrc=size=960x540:rate=30:duration=2",
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-r", "30", "-an", "-movflags", "+faststart", join(outDir, "landscape-silent.mp4"),
]));

try {
  await ensure("hevc-8bit.mp4", () => ff([
    "-f", "lavfi", "-i", "testsrc=size=320x568:rate=30:duration=1",
    "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error", "-crf", "28", "-pix_fmt", "yuv420p", "-r", "30", "-tag:v", "hvc1", "-an", join(outDir, "hevc-8bit.mp4"),
  ]));
} catch (error) {
  console.warn("HEVC fixture skipped:", error instanceof Error ? error.message.slice(0, 180) : error);
}

await ensure("music.m4a", () => ff([
  "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=4",
  "-af", "volume=0.35,pan=stereo|c0=c0|c1=c0", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", join(outDir, "music.m4a"),
]));

await ensure("still.png", () => ff([
  "-f", "lavfi", "-i", "testsrc=size=360x640:rate=1:duration=1", "-frames:v", "1", "-pix_fmt", "rgb24", join(outDir, "still.png"),
]));

console.log(`Fixtures ready in ${outDir}`);
