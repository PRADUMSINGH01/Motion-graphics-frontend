import { mkdir } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { ingestAsset, IngestError } from "@reel/ingest";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const input = arg("input");
const out = arg("out");
if (!input || !out) {
  console.error("Usage: pnpm ingest:demo --input <media> --out <artifact-dir> [--preset medium] [--crf 17]");
  process.exit(2);
}
const inputPath = resolve(input);
const outputDir = resolve(out);
await mkdir(outputDir, { recursive: true });
const assetId = arg("asset-id") ?? `ast_${basename(inputPath).replace(/[^a-zA-Z0-9]/g, "_")}`;
const started = performance.now();
let lastStage = "";
try {
  const manifest = await ingestAsset({
    inputPath, outputDir, assetId, workspaceId: arg("workspace") ?? "ws_local", displayName: basename(inputPath),
    masterPreset: arg("preset"), masterCrf: arg("crf") ? Number(arg("crf")) : undefined,
    onProgress(p) { if (p.stage !== lastStage) { lastStage = p.stage; console.log(`[${p.stage}] ${p.detail ?? ""}`); } },
  });
  console.log(JSON.stringify({ ok: true, elapsedMs: Math.round(performance.now() - started), manifest: { kind: manifest.kind, masterFrames: manifest.masterFrames, audioSamples: manifest.audioSamples, durationSeconds: manifest.durationSeconds, derivatives: manifest.derivatives, sha256: manifest.sha256 } }, null, 2));
} catch (error) {
  if (error instanceof IngestError) console.error(JSON.stringify({ ok: false, code: error.code, message: error.message }));
  else console.error(error);
  process.exit(1);
}
