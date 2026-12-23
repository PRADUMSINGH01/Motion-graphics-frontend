import type { Easing, Keyframe, KeyframeProperty, Transform } from "@reel/protocol";

export function easeValue(t: number, mode: Easing): number {
  const x = Math.min(1, Math.max(0, t));
  if (mode === "hold") return 0;
  if (mode === "linear") return x;
  // easeOut: cubic deceleration. Deterministic and shared by preview and export.
  return 1 - Math.pow(1 - x, 3);
}

export function interpolate(a: number, b: number, t: number, mode: Easing): number {
  if (mode === "hold") return a;
  return a + (b - a) * easeValue(t, mode);
}

/**
 * Resolves a keyframed numeric property at a clip-local project frame.
 * Before the first key the base value applies; after the last key its value holds.
 */
export function resolveProperty(base: number, keys: readonly Keyframe[], property: KeyframeProperty, localFrame: number): number {
  const relevant = keys.filter((k) => k.property === property).sort((a, b) => a.at - b.at);
  if (relevant.length === 0) return base;
  const first = relevant[0]!;
  if (localFrame < first.at) return base;
  let previous = first;
  for (let i = 1; i < relevant.length; i++) {
    const next = relevant[i]!;
    if (localFrame < next.at) {
      if (next.at === previous.at) {
        previous = next;
        continue;
      }
      const t = (localFrame - previous.at) / (next.at - previous.at);
      return interpolate(previous.value, next.value, t, previous.interp);
    }
    previous = next;
  }
  return previous.value;
}

export function resolveTransform(base: Transform, keys: readonly Keyframe[], localFrame: number): Transform {
  return {
    x: resolveProperty(base.x, keys, "transform.x", localFrame),
    y: resolveProperty(base.y, keys, "transform.y", localFrame),
    scaleX: resolveProperty(base.scaleX, keys, "transform.scaleX", localFrame),
    scaleY: resolveProperty(base.scaleY, keys, "transform.scaleY", localFrame),
    rotationDeg: resolveProperty(base.rotationDeg, keys, "transform.rotationDeg", localFrame),
    opacity: clamp(resolveProperty(base.opacity, keys, "transform.opacity", localFrame), 0, 1),
  };
}

/** Linear amplitude envelope for a fade over a clip of `durationSamples` at local sample `s`. */
export function fadeEnvelope(s: number, durationSamples: number, fadeInSamples: number, fadeOutSamples: number): number {
  let g = 1;
  if (fadeInSamples > 0 && s < fadeInSamples) g = Math.min(g, Math.max(0, s / fadeInSamples));
  if (fadeOutSamples > 0) {
    const remaining = durationSamples - 1 - s;
    if (remaining < fadeOutSamples) g = Math.min(g, Math.max(0, remaining / fadeOutSamples));
  }
  return g;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return gain <= 0 ? -Infinity : 20 * Math.log10(gain);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Produces right-hand keyframes after a split at `cut` while preserving the
 * animated value that applied at the cut. Original keys strictly after the cut
 * are shifted by `-cut`.
 */
export function splitKeyframes(original: readonly Keyframe[], cut: number): Keyframe[] {
  const properties = [...new Set(original.map((k) => k.property))];
  const result: Keyframe[] = [];
  for (const property of properties) {
    const keys = original.filter((k) => k.property === property).sort((a, b) => a.at - b.at);
    const beforeOrAt = keys.filter((k) => k.at <= cut);
    const after = keys.filter((k) => k.at > cut);
    if (beforeOrAt.length > 0) {
      const previous = beforeOrAt[beforeOrAt.length - 1]!;
      const next = after[0];
      let value = previous.value;
      if (next && cut > previous.at) value = interpolate(previous.value, next.value, (cut - previous.at) / (next.at - previous.at), previous.interp);
      const inheritedInterp: Easing = next && cut < next.at ? previous.interp : "hold";
      result.push({ property, at: 0, value, interp: inheritedInterp });
    }
    for (const key of after) result.push({ ...key, at: key.at - cut });
  }
  return result;
}

/** Left-hand keyframes after a split: keep keys strictly before the cut. */
export function leftSplitKeyframes(original: readonly Keyframe[], cut: number): Keyframe[] {
  return original.filter((k) => k.at < cut).map((k) => ({ ...k }));
}
