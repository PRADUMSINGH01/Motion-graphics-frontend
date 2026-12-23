import {
  MASTER_FPS,
  type AudioClip,
  type AudioContribution,
  type AudioTrack,
  type ProjectDoc,
  type RenderLayer,
  type RenderPlan,
  type ResolvedAudioKeyframe,
  type VideoClip,
  type VideoTrack,
} from "@reel/protocol";
import { clamp, dbToGain, resolveProperty, resolveTransform } from "./keyframes.js";
import { MASTER_AUDIO_SAMPLES_PER_FRAME, framesToSamples, frameToSample, masterFactor, samplesPerFrame } from "./time.js";

function visualFadeMultiplier(clip: VideoClip, localFrame: number): number {
  let g = 1;
  const { fadeInFrames, fadeOutFrames } = clip.audio;
  if (fadeInFrames > 0 && localFrame < fadeInFrames) g = Math.min(g, Math.max(0, localFrame / fadeInFrames));
  if (fadeOutFrames > 0) {
    const remaining = clip.duration - 1 - localFrame;
    if (remaining < fadeOutFrames) g = Math.min(g, Math.max(0, remaining / fadeOutFrames));
  }
  return g;
}

function videoAudioContribution(clip: VideoClip, track: VideoTrack, doc: ProjectDoc): AudioContribution | null {
  if (track.muted) return null;
  const p = doc.canvas.fps;
  const spf = samplesPerFrame(p);
  return {
    clipId: clip.id,
    trackId: track.id,
    assetId: clip.assetId,
    timelineStartSample: frameToSample(clip.start, p),
    durationSamples: framesToSamples(clip.duration, p),
    // 60 fps master frame -> 800 samples per frame.
    sourceInSample: clip.sourceInFrame * MASTER_AUDIO_SAMPLES_PER_FRAME,
    gainDb: clip.audio.gainDb,
    fadeInSamples: clip.audio.fadeInFrames * spf,
    fadeOutSamples: clip.audio.fadeOutFrames * spf,
    gainKeyframes: keyframesToGain(clip),
  };
}

function keyframesToGain(clip: VideoClip | AudioClip): ResolvedAudioKeyframe[] {
  return clip.keyframes
    .filter((k) => k.property === "audio.gainDb")
    .map((k) => ({ at: k.at, valueDb: k.value, interp: k.interp }))
    .sort((a, b) => a.at - b.at);
}

function audioContribution(clip: AudioClip, track: AudioTrack, doc: ProjectDoc): AudioContribution | null {
  if (track.muted) return null;
  const p = doc.canvas.fps;
  const spf = samplesPerFrame(p);
  return {
    clipId: clip.id,
    trackId: track.id,
    assetId: clip.assetId,
    timelineStartSample: frameToSample(clip.start, p),
    durationSamples: framesToSamples(clip.duration, p),
    sourceInSample: clip.sourceInSample,
    gainDb: clip.gainDb + track.gainDb,
    fadeInSamples: clip.fadeInFrames * spf,
    fadeOutSamples: clip.fadeOutFrames * spf,
    gainKeyframes: keyframesToGain(clip),
  };
}

/**
 * Resolves gain in dB at a clip-local project frame for an audio contribution.
 * Fades are applied as a linear amplitude multiplier separately by the audio renderer.
 */
export function resolveContributionGainDb(c: AudioContribution, localFrame: number): number {
  if (c.gainKeyframes.length === 0) return c.gainDb;
  let previous = c.gainKeyframes[0]!;
  if (localFrame < previous.at) return c.gainDb;
  for (let i = 1; i < c.gainKeyframes.length; i++) {
    const next = c.gainKeyframes[i]!;
    if (localFrame < next.at) {
      if (next.at === previous.at) { previous = next; continue; }
      if (previous.interp === "hold") return c.gainDb + previous.valueDb;
      const t = (localFrame - previous.at) / (next.at - previous.at);
      const eased = previous.interp === "linear" ? t : 1 - Math.pow(1 - t, 3);
      return c.gainDb + previous.valueDb + (next.valueDb - previous.valueDb) * eased;
    }
    previous = next;
  }
  return c.gainDb + previous.valueDb;
}

/**
 * Pure frame evaluator. Preview and export call this same function with the
 * same committed document snapshot and project frame index.
 */
export function evaluate(doc: ProjectDoc, frame: number): RenderPlan {
  if (!Number.isInteger(frame)) throw new RangeError("Frame must be an integer");
  const fps = doc.canvas.fps;
  const layers: RenderLayer[] = [];
  const audio: AudioContribution[] = [];
  let zIndex = 0;

  for (const track of doc.tracks) {
    if (track.type === "video") {
      for (const clip of track.clips) {
        if (frame < clip.start || frame >= clip.start + clip.duration) continue;
        const localFrame = frame - clip.start;
        if (!track.hidden) {
          const transform = resolveTransform(clip.transform, clip.keyframes, localFrame);
          let opacity = transform.opacity;
          if (clip.kind === "video") opacity *= visualFadeMultiplier(clip, localFrame);
          opacity = clamp(opacity, 0, 1);
          const base = { clipId: clip.id, trackId: track.id, zIndex, localFrame, transform, opacity };
          switch (clip.kind) {
            case "video":
              layers.push({
                ...base,
                kind: "video",
                assetId: clip.assetId,
                sourceFrame: clip.sourceInFrame + localFrame * masterFactor(fps),
                fit: clip.fit,
                ...(clip.crop ? { crop: clip.crop } : {}),
                effects: clip.effects.map((e) => ({ ...e })),
              });
              break;
            case "image":
              layers.push({ ...base, kind: "image", assetId: clip.assetId, fit: clip.fit, effects: clip.effects.map((e) => ({ ...e })) });
              break;
            case "text":
              layers.push({ ...base, kind: "text", text: clip.text, style: { ...clip.style } });
              break;
            case "shape":
              layers.push({ ...base, kind: "shape", shape: clip.shape, width: clip.width, height: clip.height, fill: clip.fill, cornerRadius: clip.cornerRadius });
              break;
          }
          zIndex++;
        }
        if (clip.kind === "video") {
          const c = videoAudioContribution(clip, track, doc);
          if (c) audio.push(c);
        }
      }
    } else {
      for (const clip of track.clips) {
        if (frame < clip.start || frame >= clip.start + clip.duration) continue;
        const c = audioContribution(clip, track, doc);
        if (c) audio.push(c);
      }
    }
  }

  return {
    frame,
    fps,
    durationFrames: doc.durationFrames,
    canvas: { width: doc.canvas.width, height: doc.canvas.height, background: doc.canvas.background },
    layers,
    audio,
  };
}

/**
 * Returns every audio contribution in the project, independent of playhead,
 * for offline mixdown. Video clips contribute only when their track is not muted.
 */
export function collectAudioContributions(doc: ProjectDoc): AudioContribution[] {
  const audio: AudioContribution[] = [];
  for (const track of doc.tracks) {
    if (track.type === "video") {
      for (const clip of track.clips) {
        if (clip.kind !== "video") continue;
        const c = videoAudioContribution(clip, track, doc);
        if (c) audio.push(c);
      }
    } else {
      for (const clip of track.clips) {
        const c = audioContribution(clip, track, doc);
        if (c) audio.push(c);
      }
    }
  }
  return audio;
}

/** Convenience for audio code: amplitude at a clip-local sample including static/keyframed gain and fades. */
export function contributionGainAtSample(c: AudioContribution, localSample: number, fps: 30 | 60): number {
  const spf = samplesPerFrame(fps);
  const localFrame = Math.min(Math.floor(localSample / spf), Math.max(0, Math.floor(c.durationSamples / spf) - 1));
  const db = resolveContributionGainDb(c, localFrame);
  let amp = dbToGain(db);
  if (c.fadeInSamples > 0 && localSample < c.fadeInSamples) amp *= Math.max(0, localSample / c.fadeInSamples);
  if (c.fadeOutSamples > 0) {
    const remaining = c.durationSamples - 1 - localSample;
    if (remaining < c.fadeOutSamples) amp *= Math.max(0, remaining / c.fadeOutSamples);
  }
  return amp;
}

export { MASTER_FPS };
