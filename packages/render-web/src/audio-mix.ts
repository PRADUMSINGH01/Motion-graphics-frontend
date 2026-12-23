import { collectAudioContributions, contributionGainAtSample, framesToSamples } from "@reel/engine";
import { AUDIO_SAMPLE_RATE, type ProjectDoc } from "@reel/protocol";

export interface OfflineAudioResult {
  channels: [Float32Array, Float32Array];
  sampleRate: number;
}

export interface OfflineMixOptions {
  onProgress?: (fraction: number) => void;
}

/**
 * Offline mixdown in the window/audio realm. The resulting planar PCM is
 * transferred to the export worker, where native WebCodecs AAC encoding and
 * muxing run. This is the same gain/fade/keyframe DSP contract as preview.
 */
export async function renderOfflineMix(doc: ProjectDoc, audioMasterUrls: Readonly<Record<string, string | undefined>>, opts: OfflineMixOptions = {}): Promise<OfflineAudioResult> {
  const OfflineCtx = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!OfflineCtx) throw new Error("OfflineAudioContext is unavailable in this browser");
  const fps = doc.canvas.fps;
  const totalSamples = framesToSamples(doc.durationFrames, fps);
  const ctx = new OfflineCtx(2, totalSamples, AUDIO_SAMPLE_RATE);
  const contributions = collectAudioContributions(doc).filter((c) => Boolean(audioMasterUrls[c.assetId]));
  const decoded = new Map<string, AudioBuffer>();

  for (const [index, c] of contributions.entries()) {
    const url = audioMasterUrls[c.assetId]!;
    let buffer = decoded.get(url);
    if (!buffer) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Could not fetch audio master for ${c.assetId}: HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      buffer = await ctx.decodeAudioData(bytes.slice(0));
      decoded.set(url, buffer);
    }
    const startTime = c.timelineStartSample / AUDIO_SAMPLE_RATE;
    const available = Math.max(0, buffer.length - c.sourceInSample);
    const durationSamples = Math.min(c.durationSamples, available);
    if (durationSamples <= 0) continue;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const envelope = new Float32Array(durationSamples);
    for (let s = 0; s < durationSamples; s++) envelope[s] = contributionGainAtSample(c, s, fps);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(envelope[0] ?? 0, startTime);
    if (durationSamples > 1) gain.gain.setValueCurveAtTime(envelope, startTime, durationSamples / AUDIO_SAMPLE_RATE);
    else gain.gain.setValueAtTime(envelope[0] ?? 0, startTime);
    source.connect(gain).connect(ctx.destination);
    source.start(startTime, c.sourceInSample / AUDIO_SAMPLE_RATE, durationSamples / AUDIO_SAMPLE_RATE);
    opts.onProgress?.((index + 1) / Math.max(1, contributions.length));
  }
  const rendered = await ctx.startRendering();
  const channels: [Float32Array, Float32Array] = [new Float32Array(totalSamples), new Float32Array(totalSamples)];
  for (let ch = 0; ch < 2; ch++) {
    const data = rendered.getChannelData(ch);
    channels[ch]!.set(data.subarray(0, totalSamples));
  }
  return { channels, sampleRate: AUDIO_SAMPLE_RATE };
}
