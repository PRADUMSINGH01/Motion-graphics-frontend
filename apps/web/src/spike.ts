import {
  EXPORT_PRESETS,
  type ExportPresetId,
  type ProjectDoc,
} from "@reel/protocol";
import {
  applyCommand,
  makeShapeClip,
  makeTextClip,
  makeVideoClip,
  makeVideoTrack,
  newProject,
} from "@reel/engine";
import {
  exportLocal,
  PreviewRenderer,
  probeCapabilities,
  type ExportProgress,
} from "@reel/render-web";

const log = (...args: unknown[]) => {
  const text = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a, null, 2))).join(" ");
  const el = document.querySelector("#output");
  if (el) el.textContent = text;
  console.log(text);
};
const status = (text: string) => { const el = document.querySelector("#status"); if (el) el.textContent = text; };

const params = new URLSearchParams(location.search);
const base = params.get("base") ?? "/@fs/E:/reel-editor/artifacts/test-ingest/portrait30/ingest-v1";
const assetId = "ast_spike";
const urls = {
  masterUrl: `${base}/render.mp4`,
  proxyUrl: `${base}/preview.mp4`,
  audioMasterUrl: `${base}/audio-master.flac`,
};

let renderer: PreviewRenderer | null = null;
let currentDoc: ProjectDoc | null = null;

function makeDoc(durationFrames: number, clips = 1, fps: 30 | 60 = 30): ProjectDoc {
  let doc = newProject({ id: "prj_spike", title: "Spike reel", fps, durationFrames });
  const perClip = fps === 30 ? 90 : 180;
  for (let i = 0; i < clips; i++) {
    const start = i * perClip;
    const duration = Math.min(perClip, durationFrames - start);
    if (duration <= 0) break;
    const clip = makeVideoClip({ id: `clp_v_${i}`, assetId, start, duration });
    doc = applyCommand(doc, { type: "clip.add", trackId: "trk_v_main", clip }, { masterFrames: { [assetId]: 180 }, audioSamples: { [assetId]: 144_000 } }).doc;
  }
  doc = applyCommand(doc, { type: "track.add", track: makeVideoTrack("trk_v_overlay", "Overlays") }).doc;
  doc = applyCommand(doc, { type: "clip.add", trackId: "trk_v_overlay", clip: makeTextClip({ id: "clp_title", text: "REEL ENGINE", start: 0, duration: durationFrames }) }).doc;
  doc = applyCommand(doc, { type: "track.add", track: makeVideoTrack("trk_v_graphic", "Graphics") }).doc;
  doc = applyCommand(doc, { type: "clip.add", trackId: "trk_v_graphic", clip: makeShapeClip({ id: "clp_accent", start: 0, duration: durationFrames }) }).doc;
  return doc;
}

async function initPreview(doc: ProjectDoc): Promise<void> {
  status("Starting preview worker…");
  const canvas = document.querySelector("#preview") as HTMLCanvasElement;
  renderer = new PreviewRenderer();
  renderer.attachCanvas(canvas);
  const info = await renderer.ready;
  log("GL ready", info);
  const asset = await renderer.loadVideo(assetId, urls.proxyUrl, "proxy");
  log("Proxy loaded", asset);
  currentDoc = doc;
  renderer.setProject(doc);
  // Let the worker apply the snapshot before the first request.
  await new Promise((r) => setTimeout(r, 0));
}

const api = {
  async probe() {
    const report = await probeCapabilities();
    log(report);
    return report;
  },
  async preview(frame = 0) {
    if (!renderer) throw new Error("Call init first");
    status(`Rendering frame ${frame}`);
    const result = await renderer.renderFrame(frame);
    log("Preview rendered", result);
    return result;
  },
  async previewBenchmark(frames = 90) {
    if (!renderer) throw new Error("Call init first");
    const times: number[] = [];
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      const r = await renderer.renderFrame(f);
      times.push(r.elapsedMs);
    }
    const sorted = [...times].sort((a, b) => a - b);
    const result = {
      frames,
      wallMs: performance.now() - t0,
      avgWorkerMs: times.reduce((a, b) => a + b, 0) / frames,
      p50WorkerMs: sorted[Math.floor(frames * 0.5)]!,
      p95WorkerMs: sorted[Math.floor(frames * 0.95)]!,
      maxWorkerMs: sorted[frames - 1]!,
    };
    log("Preview benchmark", result);
    return result;
  },
  async initPreview(durationFrames = 90, clips = 1) {
    const doc = makeDoc(durationFrames, clips);
    await initPreview(doc);
    return { durationFrames: doc.durationFrames, tracks: doc.tracks.length, clips: doc.tracks[0]!.clips.length };
  },
  async export(presetId: ExportPresetId = "reel-1080p30-v1", clips = 1, durationFrames?: number, download = true) {
    status("Preparing export…");
    const fps = presetId === "reel-1080p60-v1" ? 60 : 30;
    const perClip = fps === 30 ? 90 : 180;
    const duration = durationFrames ?? clips * perClip;
    const doc = makeDoc(duration, clips, fps);
    const updates: ExportProgress[] = [];
    const started = performance.now();
    const result = await exportLocal({ doc, assets: { [assetId]: urls }, presetId }, {
      onProgress: (p) => { updates.push({ ...p }); (api as any)._lastProgress = updates; status(`${p.stage} ${p.framesDone}/${p.totalFrames}`); if (p.framesDone === 0 || p.stage === "finalizing") console.log("[progress]", JSON.stringify(p)); },
    });
    const summary = { elapsedMs: performance.now() - started, workerElapsedMs: result.elapsedMs, frames: result.frames, bytes: result.buffer.byteLength, encoderResult: result.encoderResult, presetId, width: EXPORT_PRESETS[presetId].width, height: EXPORT_PRESETS[presetId].height, progressSamples: updates.length };
    (api as any)._lastExport = result.buffer;
    status("Export complete");
    log("Export complete", summary);
    if (download) {
      const a = document.createElement("a");
      a.download = `reel-spike-${presetId}-${result.frames}f.mp4`;
      a.href = URL.createObjectURL(new Blob([result.buffer], { type: "video/mp4" }));
      document.body.append(a);
      a.click();
    }
    return summary;
  },
  async exportRaw(presetId: ExportPresetId = "reel-1080p30-v1", clips = 1, durationFrames?: number) {
    const fps = presetId === "reel-1080p60-v1" ? 60 : 30;
    const perClip = fps === 30 ? 90 : 180;
    const duration = durationFrames ?? clips * perClip;
    const doc = makeDoc(duration, clips, fps);
    return exportLocal({ doc, assets: { [assetId]: urls }, presetId });
  },
};

(window as any).__reelSpike = api;
status("Spike API ready");
void api.probe().catch((error) => { status(`Probe error: ${error}`); console.error(error); });

export {};
