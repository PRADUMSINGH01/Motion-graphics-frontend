import type { DemuxedVideo } from "./demux.js";

export interface VideoSourceOptions {
  /** Proxy decoding deliberately prefers software to leave hardware sessions for export. */
  preferSoftware?: boolean;
  maxForwardFeed?: number;
}

interface Waiter {
  resolve: (frame: VideoFrame) => void;
  reject: (error: Error) => void;
}

/**
 * Seekable decode session for one normalized 60 fps source.
 * Every VideoFrame emitted by the decoder is either handed to the caller
 * (who must close it), retained in a bounded presentation queue, or closed.
 */
export class VideoFrameSource {
  private decoder: VideoDecoder | null = null;
  private nextFeedIndex = 0;
  private lastResetSync = -1;
  private frames = new Map<number, VideoFrame>();
  private waiters = new Map<number, Waiter>();
  private failure: Error | null = null;
  private closed = false;
  private readonly maxForwardFeed: number;

  constructor(readonly video: DemuxedVideo, private readonly opts: VideoSourceOptions = {}) {
    this.maxForwardFeed = opts.maxForwardFeed ?? 120;
    if (video.samples.length === 0 || video.syncSamples.length === 0) throw new Error("Video source has no decodable samples");
  }

  get frameRate(): number {
    const first = this.video.samples[0]!;
    return first.durationUs > 0 ? 1_000_000 / first.durationUs : 60;
  }

  private config(): VideoDecoderConfig {
    return {
      codec: this.video.codec,
      codedWidth: this.video.codedWidth || undefined,
      codedHeight: this.video.codedHeight || undefined,
      ...(this.video.description ? { description: this.video.description } : {}),
      hardwareAcceleration: this.opts.preferSoftware ? "prefer-software" : "prefer-hardware",
      optimizeForLatency: Boolean(this.opts.preferSoftware),
    } as VideoDecoderConfig;
  }

  private destroyDecoder(): void {
    if (this.decoder) {
      try { this.decoder.close(); } catch { /* already closed */ }
      this.decoder = null;
    }
  }

  private rejectWaiters(error: Error): void {
    for (const w of this.waiters.values()) w.reject(error);
    this.waiters.clear();
  }

  private closeQueuedBefore(timestampUs?: number): void {
    for (const [ts, frame] of this.frames) {
      if (timestampUs === undefined || ts < timestampUs) {
        frame.close();
        this.frames.delete(ts);
      }
    }
  }

  private resetAt(sampleIndex: number): void {
    this.closeQueuedBefore();
    this.rejectWaiters(new Error("Decoder reset by a newer seek"));
    this.destroyDecoder();
    const decoder = new VideoDecoder({
      output: (frame) => {
        if (this.closed) { frame.close(); return; }
        const ts = frame.timestamp;
        const waiter = this.waiters.get(ts);
        if (waiter) {
          this.waiters.delete(ts);
          waiter.resolve(frame);
        } else {
          // Keep only frames near the request horizon; stray reordered frames can be discarded safely.
          const old = this.frames.get(ts);
          if (old) old.close();
          this.frames.set(ts, frame);
          this.closeQueuedBefore(ts - 120_000);
        }
      },
      error: (error) => {
        const err = new Error(`VideoDecoder error: ${error.message}`);
        this.failure = err;
        this.rejectWaiters(err);
        this.destroyDecoder();
      },
    });
    try {
      decoder.configure(this.config());
    } catch (error) {
      // Some installations expose software decode but reject the hardware preference.
      if (this.opts.preferSoftware) {
        try { decoder.configure({ ...this.config(), hardwareAcceleration: "no-preference", optimizeForLatency: false }); }
        catch { throw error; }
      } else {
        try { decoder.configure({ ...this.config(), hardwareAcceleration: "prefer-software" }); }
        catch { throw error; }
      }
    }
    this.decoder = decoder;
    this.nextFeedIndex = sampleIndex;
    this.lastResetSync = sampleIndex;
    this.failure = null;
  }

  private nearestSyncAtOrBefore(target: number): number {
    let best = 0;
    for (const sync of this.video.syncSamples) {
      if (sync <= target) best = sync;
      else break;
    }
    return best;
  }

  private feedUntil(targetIndex: number): void {
    const decoder = this.decoder;
    if (!decoder) throw new Error("Decoder is not configured");
    for (let i = this.nextFeedIndex; i <= targetIndex; i++) {
      const sample = this.video.samples[i]!;
      decoder.decode(new EncodedVideoChunk({
        type: sample.isSync ? "key" : "delta",
        timestamp: sample.timestampUs,
        duration: sample.durationUs,
        data: sample.data,
      }));
    }
    this.nextFeedIndex = targetIndex + 1;
  }

  /** Returns the presentation frame for a 60 fps master frame index. Caller owns and must close it. */
  async getFrame(frameIndex: number): Promise<VideoFrame> {
    if (this.closed) throw new Error("Video source is closed");
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= this.video.samples.length) {
      throw new RangeError(`Source frame ${frameIndex} is outside [0, ${this.video.samples.length - 1}]`);
    }
    const target = this.video.samples[frameIndex]!;
    const ts = target.timestampUs;
    this.closeQueuedBefore(ts);
    const queued = this.frames.get(ts);
    if (queued) {
      this.frames.delete(ts);
      this.closeQueuedBefore(ts);
      return queued;
    }
    const needsReset = !this.decoder || this.failure !== null || frameIndex < this.nextFeedIndex || frameIndex - this.nextFeedIndex > this.maxForwardFeed;
    if (needsReset) {
      const sync = this.nearestSyncAtOrBefore(frameIndex);
      this.resetAt(sync);
      if (this.lastResetSync > frameIndex) throw new Error("Seek resolved to a sync sample after the target");
    }
    const decoder = this.decoder;
    if (!decoder) throw new Error("Decoder is unavailable");
    if (frameIndex >= this.nextFeedIndex) this.feedUntil(frameIndex);
    const existing = this.frames.get(ts);
    if (existing) {
      this.frames.delete(ts);
      this.closeQueuedBefore(ts);
      return existing;
    }
    const frame = await new Promise<VideoFrame>((resolve, reject) => {
      this.waiters.set(ts, { resolve, reject });
    });
    this.closeQueuedBefore(ts);
    return frame;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectWaiters(new Error("Video source closed"));
    this.closeQueuedBefore();
    this.destroyDecoder();
  }
}
