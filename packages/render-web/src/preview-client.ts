import type { ProjectDoc } from "@reel/protocol";
import type { PreviewToWorker, WorkerToPreview } from "./messages.js";

export interface RendererInfo {
  glVersion: string;
  renderer: string;
  maxTextureSize: number;
}

interface PendingRender {
  resolve: (result: { frame: number; elapsedMs: number; layerCount: number }) => void;
  reject: (error: Error) => void;
}

interface PendingAsset {
  resolve: (info: Extract<WorkerToPreview, { type: "assetLoaded" }>) => void;
  reject: (error: Error) => void;
}

/**
 * Main-thread facade for the preview worker. Only control messages and small
 * numbers cross this boundary; decoded frames and textures stay in the worker.
 */
export class PreviewRenderer {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingRender>();
  private pendingAssets = new Map<string, PendingAsset>();
  private generation = 0;
  private readyResolve!: (info: RendererInfo) => void;
  private readyReject!: (error: Error) => void;
  readonly ready: Promise<RendererInfo>;

  constructor() {
    this.worker = new Worker(new URL("./preview.worker.ts", import.meta.url), { type: "module", name: "reel-preview" });
    this.ready = new Promise<RendererInfo>((resolve, reject) => { this.readyResolve = resolve; this.readyReject = reject; });
    this.worker.onmessage = (event: MessageEvent<WorkerToPreview>) => this.receive(event.data);
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "Preview worker crashed");
      this.readyReject(error);
      for (const p of this.pending.values()) p.reject(error);
      for (const p of this.pendingAssets.values()) p.reject(error);
      this.pending.clear();
      this.pendingAssets.clear();
    };
  }

  private post(message: PreviewToWorker, transfer?: Transferable[]): void {
    this.worker.postMessage(message, transfer ?? []);
  }

  private receive(message: WorkerToPreview): void {
    switch (message.type) {
      case "ready":
        this.readyResolve({ glVersion: message.glVersion, renderer: message.renderer, maxTextureSize: message.maxTextureSize });
        return;
      case "rendered": {
        const p = this.pending.get(message.id);
        if (p) { this.pending.delete(message.id); p.resolve({ frame: message.frame, elapsedMs: message.elapsedMs, layerCount: message.layerCount }); }
        return;
      }
      case "renderError": {
        const p = this.pending.get(message.id);
        if (p) { this.pending.delete(message.id); p.reject(Object.assign(new Error(message.message), { code: message.code })); }
        return;
      }
      case "assetLoaded": {
        const key = `${message.role}:${message.assetId}`;
        const p = this.pendingAssets.get(key);
        if (p) { this.pendingAssets.delete(key); p.resolve(message); }
        return;
      }
      case "assetError": {
        for (const role of ["proxy", "master", "image"] as const) {
          const key = `${role}:${message.assetId}`;
          const p = this.pendingAssets.get(key);
          if (p) { this.pendingAssets.delete(key); p.reject(new Error(message.message)); }
        }
        return;
      }
      case "workerError": {
        const error = new Error(message.message);
        for (const p of this.pending.values()) p.reject(error);
        this.pending.clear();
        return;
      }
      default:
        return;
    }
  }

  attachCanvas(canvas: HTMLCanvasElement): void {
    const offscreen = canvas.transferControlToOffscreen();
    this.post({ type: "init", canvas: offscreen }, [offscreen]);
  }

  setProject(doc: ProjectDoc): void {
    this.generation++;
    this.post({ type: "setProject", generation: this.generation, doc });
  }

  loadVideo(assetId: string, url: string, role: "proxy" | "master" = "proxy"): Promise<Extract<WorkerToPreview, { type: "assetLoaded" }>> {
    return new Promise((resolve, reject) => {
      const key = `${role}:${assetId}`;
      this.pendingAssets.set(key, { resolve, reject });
      this.post({ type: "loadVideo", assetId, url, role });
    });
  }

  loadImage(assetId: string, url: string): Promise<Extract<WorkerToPreview, { type: "assetLoaded" }>> {
    return new Promise((resolve, reject) => {
      this.pendingAssets.set(`image:${assetId}`, { resolve, reject });
      this.post({ type: "loadImage", assetId, url });
    });
  }

  renderFrame(frame: number): Promise<{ frame: number; elapsedMs: number; layerCount: number }> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.post({ type: "render", id, frame });
    });
  }

  releaseVideo(assetId: string): void {
    this.post({ type: "releaseVideo", assetId });
  }

  dispose(): void {
    try { this.post({ type: "close" }); } finally { this.worker.terminate(); }
    for (const p of this.pending.values()) p.reject(new Error("Preview renderer disposed"));
    for (const p of this.pendingAssets.values()) p.reject(new Error("Preview renderer disposed"));
    this.pending.clear();
    this.pendingAssets.clear();
  }
}
