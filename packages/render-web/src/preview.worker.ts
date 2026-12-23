/// <reference lib="webworker" />
import { evaluate } from "@reel/engine";
import type { ProjectDoc, RenderPlan, TextRenderLayer, ShapeRenderLayer } from "@reel/protocol";
import { demuxMp4Video } from "./demux.js";
import { GlCompositor } from "./gl-renderer.js";
import type { PreviewToWorker, WorkerToPreview } from "./messages.js";
import { rasterizeShapeLayer, rasterizeTextLayer } from "./text-raster.js";
import { VideoFrameSource } from "./video-source.js";

const scope = self as unknown as DedicatedWorkerGlobalScope;
let compositor: GlCompositor | null = null;
let doc: ProjectDoc | null = null;
let generation = 0;
const videos = new Map<string, VideoFrameSource>();
const images = new Map<string, ImageBitmap>();
const clipSessions = new Map<string, { assetId: string; source: VideoFrameSource; lastSourceFrame: number }>();
const vectorSignatures = new Map<string, string>();
let queue: Promise<void> = Promise.resolve();

function send(message: WorkerToPreview): void {
  scope.postMessage(message);
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function updateVectorTextures(plan: RenderPlan): void {
  const gl = compositor!;
  for (const layer of plan.layers) {
    if (layer.kind === "text") {
      const signature = JSON.stringify({ text: layer.text, style: layer.style });
      const key = `layer:${layer.clipId}`;
      if (vectorSignatures.get(key) === signature && gl.getTexture(key)) continue;
      gl.uploadRaster(layer.clipId, rasterizeTextLayer(layer as TextRenderLayer), "text");
      vectorSignatures.set(key, signature);
    } else if (layer.kind === "shape") {
      const s = layer as ShapeRenderLayer;
      const signature = JSON.stringify({ shape: s.shape, width: s.width, height: s.height, fill: s.fill, cornerRadius: s.cornerRadius });
      const key = `layer:${layer.clipId}`;
      if (vectorSignatures.get(key) === signature && gl.getTexture(key)) continue;
      gl.uploadRaster(layer.clipId, rasterizeShapeLayer(s), "shape");
      vectorSignatures.set(key, signature);
    }
  }
}

async function handle(message: PreviewToWorker): Promise<void> {
  switch (message.type) {
    case "init": {
      compositor?.destroy();
      compositor = new GlCompositor(message.canvas);
      const gl = compositor.gl;
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
      send({ type: "ready", glVersion: String(gl.getParameter(gl.VERSION)), renderer, maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) });
      return;
    }
    case "setProject": {
      doc = message.doc;
      generation = message.generation;
      send({ type: "projectSet", generation });
      return;
    }
    case "loadVideo": {
      const started = performance.now();
      try {
        if (!message.url.startsWith("blob:") && !message.url.startsWith("/") && !message.url.startsWith("http")) throw new Error("Unsupported media URL");
        const response = await fetch(message.url);
        if (!response.ok) throw new Error(`Media fetch failed with HTTP ${response.status}`);
        const video = await demuxMp4Video(await response.arrayBuffer());
        videos.get(message.assetId)?.close();
        videos.set(message.assetId, new VideoFrameSource(video, { preferSoftware: message.role === "proxy" }));
        send({ type: "assetLoaded", assetId: message.assetId, role: message.role, frameCount: video.samples.length, codec: video.codec, ...(video.description ? { descriptionBytes: video.description.byteLength } : {}), width: video.codedWidth, height: video.codedHeight, elapsedMs: performance.now() - started });
      } catch (error) {
        send({ type: "assetError", assetId: message.assetId, message: describeError(error) });
      }
      return;
    }
    case "loadImage": {
      const started = performance.now();
      try {
        const response = await fetch(message.url);
        if (!response.ok) throw new Error(`Image fetch failed with HTTP ${response.status}`);
        const bitmap = await createImageBitmap(await response.blob());
        images.get(message.assetId)?.close();
        images.set(message.assetId, bitmap);
        send({ type: "assetLoaded", assetId: message.assetId, role: "image", width: bitmap.width, height: bitmap.height, elapsedMs: performance.now() - started });
      } catch (error) {
        send({ type: "assetError", assetId: message.assetId, message: describeError(error) });
      }
      return;
    }
    case "render": {
      const started = performance.now();
      try {
        if (!compositor) throw new Error("Preview renderer is not initialized");
        if (!doc) throw new Error("No project is loaded");
        const plan = evaluate(doc, message.frame);
        for (const layer of plan.layers) {
          if (layer.kind === "video") {
            let session = clipSessions.get(layer.clipId);
            if (!session || session.assetId !== layer.assetId) {
              const source = videos.get(layer.assetId);
              if (!source) throw new Error(`Proxy for asset ${layer.assetId} is not loaded`);
              session = { assetId: layer.assetId, source, lastSourceFrame: -1 };
              clipSessions.set(layer.clipId, session);
            }
            if (session.lastSourceFrame !== layer.sourceFrame) {
              const frame = await session.source.getFrame(layer.sourceFrame);
              try {
                compositor.upload(`video:${layer.clipId}`, frame, frame.displayWidth, frame.displayHeight, "video");
              } finally {
                frame.close();
              }
              session.lastSourceFrame = layer.sourceFrame;
            }
          } else if (layer.kind === "image") {
            if (!compositor.getTexture(`image:${layer.assetId}`)) {
              const bitmap = images.get(layer.assetId);
              if (!bitmap) throw new Error(`Image for asset ${layer.assetId} is not loaded`);
              compositor.upload(`image:${layer.assetId}`, bitmap, bitmap.width, bitmap.height, "image");
            }
          }
        }
        updateVectorTextures(plan);
        compositor.render(plan);
        send({ type: "rendered", id: message.id, frame: message.frame, elapsedMs: performance.now() - started, layerCount: plan.layers.length });
      } catch (error) {
        const code = error instanceof RangeError ? "source_out_of_range" : "render_failed";
        send({ type: "renderError", id: message.id, frame: message.frame, message: describeError(error), code });
      }
      return;
    }
    case "releaseVideo": {
      videos.get(message.assetId)?.close();
      videos.delete(message.assetId);
      for (const [clipId, session] of clipSessions) if (session.assetId === message.assetId) clipSessions.delete(clipId);
      return;
    }
    case "close": {
      for (const source of videos.values()) source.close();
      videos.clear();
      for (const bitmap of images.values()) bitmap.close();
      images.clear();
      clipSessions.clear();
      compositor?.destroy();
      compositor = null;
      return;
    }
  }
}

scope.onmessage = (event: MessageEvent<PreviewToWorker>) => {
  queue = queue.then(() => handle(event.data)).catch((error) => { send({ type: "workerError", message: describeError(error) }); });
};

export {};
