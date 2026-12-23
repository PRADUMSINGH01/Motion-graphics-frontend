import { enablePatches, produceWithPatches, type Patch } from "immer";
import {
  AudioClipSchema,
  type ClipAudio,
  ClipAudioSchema,
  EffectSchema,
  MAX_REEL_SECONDS,
  ProjectDocSchema,
  ShapeClipSchema,
  TextClipSchema,
  TextStyleSchema,
  TransformSchema,
  VideoClipSchema,
  VisualClipSchema,
  type AnyClip,
  type AudioClip,
  type AudioTrack,
  type Effect,
  type Keyframe,
  type KeyframeProperty,
  type ProjectDoc,
  type TextStyle,
  type Track,
  type Transform,
  type VideoClip,
  type VideoTrack,
  type VisualClip,
} from "@reel/protocol";
import { z } from "zod";
import { leftSplitKeyframes, splitKeyframes } from "./keyframes.js";
import { framesToSamples, masterFactor, samplesPerFrame } from "./time.js";

enablePatches();

export type EngineErrorCode =
  | "CLIP_NOT_FOUND"
  | "TRACK_NOT_FOUND"
  | "DUPLICATE_ID"
  | "TRACK_LOCKED"
  | "OVERLAP"
  | "OUT_OF_BOUNDS"
  | "SOURCE_OUT_OF_BOUNDS"
  | "INVALID_ARGUMENT"
  | "INVALID_DOCUMENT"
  | "WRONG_KIND";

export class EngineError extends Error {
  constructor(public readonly code: EngineErrorCode, message: string, public readonly path?: string) {
    super(message);
    this.name = "EngineError";
  }
}

/** Optional media limits supplied by the platform from asset metadata. */
export interface CommandContext {
  /** Number of frames in each normalized 60 fps edit master. */
  masterFrames?: Readonly<Record<string, number>>;
  /** Number of samples in each 48 kHz audio master. */
  audioSamples?: Readonly<Record<string, number>>;
  /** Number of pixels/half-open duration is not needed for images. */
}

export type EngineCommand =
  | { type: "project.set"; title?: string; durationFrames?: number }
  | { type: "track.add"; track: Track }
  | { type: "track.set"; trackId: string; name?: string; muted?: boolean; hidden?: boolean; locked?: boolean; gainDb?: number }
  | { type: "clip.add"; trackId: string; clip: AnyClip }
  | { type: "clip.remove"; clipId: string }
  | { type: "clip.move"; clipId: string; start: number; targetTrackId?: string }
  | { type: "clip.duplicate"; clipId: string; newId: string; targetStart?: number }
  | { type: "clip.trimStart"; clipId: string; deltaFrames: number }
  | { type: "clip.trimEnd"; clipId: string; deltaFrames: number }
  | { type: "clip.split"; clipId: string; atFrame: number; newId: string }
  | { type: "clip.setTransform"; clipId: string; patch: Partial<Transform> }
  | { type: "clip.setEffects"; clipId: string; effects: Effect[] }
  | { type: "clip.setFit"; clipId: string; fit: "cover" | "contain" }
  | { type: "clip.setCrop"; clipId: string; crop: VideoClip["crop"] | null }
  | { type: "clip.setText"; clipId: string; text?: string; style?: Partial<TextStyle> }
  | { type: "clip.setShape"; clipId: string; patch: Partial<Pick<ShapeClip, "width" | "height" | "fill" | "cornerRadius">> }
  | { type: "clip.setAudio"; clipId: string; patch: Partial<{ gainDb: number } & ClipAudio> }
  | { type: "keyframe.upsert"; clipId: string; keyframe: Keyframe }
  | { type: "keyframe.remove"; clipId: string; property: KeyframeProperty; at: number };

type ShapeClip = Extract<VisualClip, { kind: "shape" }>;

function invalid(message: string, code: EngineErrorCode = "INVALID_ARGUMENT", path?: string): never {
  throw new EngineError(code, message, path);
}

function findTrack(doc: ProjectDoc, trackId: string): Track {
  const track = doc.tracks.find((t) => t.id === trackId);
  if (!track) invalid(`Track not found: ${trackId}`, "TRACK_NOT_FOUND");
  return track;
}

function findClip(doc: ProjectDoc, clipId: string): { track: Track; clip: AnyClip; index: number } {
  for (const track of doc.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index >= 0) return { track, clip: track.clips[index] as AnyClip, index };
  }
  invalid(`Clip not found: ${clipId}`, "CLIP_NOT_FOUND");
}

function assertAllIdsUnique(doc: ProjectDoc): void {
  const ids = new Set<string>();
  for (const track of doc.tracks) {
    if (ids.has(track.id)) invalid(`Duplicate id: ${track.id}`, "DUPLICATE_ID");
    ids.add(track.id);
    for (const clip of track.clips) {
      if (ids.has(clip.id)) invalid(`Duplicate id: ${clip.id}`, "DUPLICATE_ID");
      ids.add(clip.id);
    }
  }
}

function isVisual(clip: AnyClip): clip is VisualClip {
  return clip.kind !== "audio";
}

function assertNoOverlap(track: Track, candidate: { id: string; start: number; duration: number }): void {
  const end = candidate.start + candidate.duration;
  for (const other of track.clips) {
    if (other.id === candidate.id) continue;
    const otherEnd = other.start + other.duration;
    if (candidate.start < otherEnd && other.start < end) invalid(`Clip overlaps "${other.id}" on track "${track.name}"`, "OVERLAP");
  }
}

function assertTimelineBounds(doc: ProjectDoc, clip: { start: number; duration: number }): void {
  if (!Number.isInteger(clip.start) || !Number.isInteger(clip.duration)) invalid("Clip timing must be integer frames");
  if (clip.start < 0) invalid("Clip cannot start before the timeline", "OUT_OF_BOUNDS");
  if (clip.duration < 1) invalid("Clip duration must be at least one frame", "OUT_OF_BOUNDS");
  if (clip.start + clip.duration > doc.durationFrames) invalid("Clip extends beyond the project duration", "OUT_OF_BOUNDS");
}

function maxMasterFrame(clip: VideoClip, ctx: CommandContext): number {
  return ctx.masterFrames?.[clip.assetId] ?? Number.POSITIVE_INFINITY;
}

function masterSamples(clip: AudioClip, ctx: CommandContext): number {
  return ctx.audioSamples?.[clip.assetId] ?? Number.POSITIVE_INFINITY;
}

function assertVideoSource(doc: ProjectDoc, clip: VideoClip, ctx: CommandContext): void {
  const factor = masterFactor(doc.canvas.fps);
  const last = clip.sourceInFrame + (clip.duration - 1) * factor;
  const limit = maxMasterFrame(clip, ctx);
  if (clip.sourceInFrame < 0 || last >= limit) invalid(`Video source span [${clip.sourceInFrame}, ${last}] exceeds the edit master (${limit} frames)`, "SOURCE_OUT_OF_BOUNDS");
}

function assertAudioSource(doc: ProjectDoc, clip: AudioClip, ctx: CommandContext): void {
  const last = clip.sourceInSample + framesToSamples(clip.duration, doc.canvas.fps) - 1;
  if (clip.sourceInSample < 0 || last >= masterSamples(clip, ctx)) invalid(`Audio source span exceeds the audio master`, "SOURCE_OUT_OF_BOUNDS");
}

function clampFades(clip: { fadeInFrames?: number; fadeOutFrames?: number }, duration: number): void {
  for (const key of ["fadeInFrames", "fadeOutFrames"] as const) {
    if (clip[key] !== undefined) clip[key] = Math.min(clip[key] as number, duration);
  }
}

function validateKeyframeValue(property: KeyframeProperty, value: number): void {
  if (!Number.isFinite(value)) invalid("Keyframe value must be finite");
  if (property === "transform.opacity" && (value < 0 || value > 1)) invalid("Opacity keyframe must be within [0, 1]");
  if (property === "transform.scaleX" || property === "transform.scaleY") if (value < 0.01 || value > 32) invalid("Scale keyframe out of range");
  if (property === "transform.x" || property === "transform.y") if (value < -4 || value > 5) invalid("Position keyframe out of range");
  if (property === "audio.gainDb" && (value < -96 || value > 24)) invalid("Gain keyframe must be within [-96, 24] dB");
}

function assertKeyframesAllowed(clip: AnyClip, keys: Keyframe[]): void {
  if (!isVisual(clip) && keys.some((k) => k.property !== "audio.gainDb")) invalid("Audio clips only support audio.gainDb keyframes");
  const seen = new Set<string>();
  for (const k of keys) {
    validateKeyframeValue(k.property, k.value);
    if (k.at < 0 || k.at >= clip.duration) invalid("Keyframe must lie within the clip", "OUT_OF_BOUNDS");
    const id = `${k.property}@${k.at}`;
    if (seen.has(id)) invalid(`Duplicate keyframe ${id}`);
    seen.add(id);
  }
}

function addFramesToKeyframes(keys: Keyframe[], shift: number): Keyframe[] {
  return keys.map((k) => ({ ...k, at: k.at + shift })).filter((k) => k.at >= 0);
}

function applyMut(doc: ProjectDoc, cmd: EngineCommand, ctx: CommandContext): void {
  switch (cmd.type) {
    case "project.set": {
      if (cmd.title !== undefined) doc.title = cmd.title;
      if (cmd.durationFrames !== undefined) {
        const max = doc.canvas.fps * MAX_REEL_SECONDS;
        if (!Number.isInteger(cmd.durationFrames) || cmd.durationFrames < 1 || cmd.durationFrames > max) invalid(`Project duration must be 1..${max} frames`, "OUT_OF_BOUNDS");
        for (const track of doc.tracks) for (const clip of track.clips) if (clip.start + clip.duration > cmd.durationFrames) invalid(`Clip "${clip.id}" would exceed the new project duration`, "OUT_OF_BOUNDS");
        doc.durationFrames = cmd.durationFrames;
      }
      return;
    }
    case "track.add": {
      if (doc.tracks.some((t) => t.id === cmd.track.id)) invalid(`Duplicate track id: ${cmd.track.id}`, "DUPLICATE_ID");
      if (doc.tracks.length >= 6) invalid("At most 4 visual and 2 audio tracks are supported", "OUT_OF_BOUNDS");
      const parsed = (cmd.track.type === "video" ? VideoTrackLike : AudioTrackLike).safeParse(cmd.track);
      if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? "Invalid track");
      const visual = doc.tracks.filter((t) => t.type === "video").length;
      const audio = doc.tracks.filter((t) => t.type === "audio").length;
      if (cmd.track.type === "video" && visual >= 4) invalid("At most 4 visual tracks are allowed");
      if (cmd.track.type === "audio" && audio >= 2) invalid("At most 2 audio tracks are allowed");
      if (cmd.track.clips.length > 0) invalid("Add tracks empty, then add clips with validated positions");
      doc.tracks.push(structuredClone(cmd.track));
      return;
    }
    case "track.set": {
      const track = findTrack(doc, cmd.trackId);
      if (cmd.name !== undefined) track.name = cmd.name;
      if (cmd.muted !== undefined) track.muted = cmd.muted;
      if (cmd.locked !== undefined) track.locked = cmd.locked;
      if (cmd.hidden !== undefined) {
        if (track.type !== "video") invalid("Only visual tracks can be hidden");
        track.hidden = cmd.hidden;
      }
      if (cmd.gainDb !== undefined) {
        if (track.type !== "audio") invalid("Only audio tracks have track gain");
        if (!Number.isFinite(cmd.gainDb) || cmd.gainDb < -96 || cmd.gainDb > 24) invalid("Track gain must be within [-96, 24] dB");
        track.gainDb = cmd.gainDb;
      }
      return;
    }
    case "clip.add": {
      const track = findTrack(doc, cmd.trackId);
      if (track.locked) invalid(`Track "${track.name}" is locked`, "TRACK_LOCKED");
      const clip = structuredClone(cmd.clip);
      if (isVisual(clip) !== (track.type === "video")) invalid("Clip kind is not valid for this track", "WRONG_KIND");
      if (track.clips.some((c) => c.id === clip.id) || doc.tracks.some((t) => t.id === clip.id)) invalid(`Duplicate id: ${clip.id}`, "DUPLICATE_ID");
      if (track.clips.length >= 300) invalid("Track clip limit reached");
      const parsed = (track.type === "video" ? VisualClipSchema : AudioClipSchema).safeParse(clip);
      if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? "Invalid clip");
      assertTimelineBounds(doc, clip);
      assertNoOverlap(track, clip);
      assertKeyframesAllowed(clip, clip.keyframes);
      if (track.type === "video") {
        if (clip.kind === "video") {
          const v = clip as VideoClip;
          assertVideoSource(doc, v, ctx);
          clampFades(v.audio, v.duration);
        }
      } else {
        const a = clip as AudioClip;
        assertAudioSource(doc, a, ctx);
        clampFades(a, a.duration);
      }
      (track.clips as AnyClip[]).push(clip);
      return;
    }
    case "clip.remove": {
      const { track, index } = findClip(doc, cmd.clipId);
      if (track.locked) invalid(`Track "${track.name}" is locked`, "TRACK_LOCKED");
      track.clips.splice(index, 1);
      return;
    }
    case "clip.move": {
      const { track: source, clip, index } = findClip(doc, cmd.clipId);
      if (source.locked) invalid(`Track "${source.name}" is locked`, "TRACK_LOCKED");
      const target = cmd.targetTrackId ? findTrack(doc, cmd.targetTrackId) : source;
      if (target.type !== source.type) invalid("Clips can only move between tracks of the same kind", "WRONG_KIND");
      if (target.locked) invalid(`Track "${target.name}" is locked`, "TRACK_LOCKED");
      if (!Number.isInteger(cmd.start)) invalid("Clip start must be an integer frame");
      const moved = { ...clip, start: cmd.start };
      assertTimelineBounds(doc, moved);
      if (target.id === source.id) {
        assertNoOverlap(target, moved);
        const updated = target.clips.slice();
        updated[index] = moved as never;
        (target.clips as AnyClip[]) = updated.sort((a, b) => a.start - b.start);
      } else {
        assertNoOverlap(target, moved);
        if (target.clips.length >= 300) invalid("Track clip limit reached");
        source.clips.splice(index, 1);
        (target.clips as AnyClip[]).push(moved);
      }
      return;
    }
    case "clip.duplicate": {
      const { track, clip } = findClip(doc, cmd.clipId);
      if (track.locked) invalid(`Track "${track.name}" is locked`, "TRACK_LOCKED");
      if (track.clips.length >= 300) invalid("Track clip limit reached");
      if (cmd.newId === clip.id || doc.tracks.some((t) => t.id === cmd.newId || t.clips.some((c) => c.id === cmd.newId))) invalid(`Duplicate id: ${cmd.newId}`, "DUPLICATE_ID");
      const copy = structuredClone(clip) as AnyClip;
      copy.id = cmd.newId;
      copy.start = cmd.targetStart ?? clip.start + clip.duration;
      assertTimelineBounds(doc, copy);
      assertNoOverlap(track, copy);
      (track.clips as AnyClip[]).push(copy);
      return;
    }
    case "clip.trimStart": {
      const { track, clip } = findClip(doc, cmd.clipId);
      if (track.locked) invalid(`Track "${track.name}" is locked`, "TRACK_LOCKED");
      const delta = cmd.deltaFrames;
      if (!Number.isInteger(delta) || delta === 0) invalid("Trim delta must be a non-zero integer frame count");
      const updated = structuredClone(clip) as AnyClip;
      updated.start = clip.start + delta;
      updated.duration = clip.duration - delta;
      assertTimelineBounds(doc, updated);
      assertNoOverlap(track, updated);
      if (updated.kind === "video") {
        const u = updated as VideoClip;
        const src = clip as VideoClip;
        const factor = masterFactor(doc.canvas.fps);
        u.sourceInFrame = src.sourceInFrame + delta * factor;
        u.keyframes = delta > 0 ? splitKeyframes(src.keyframes, delta) : addFramesToKeyframes(src.keyframes, -delta);
        u.audio.fadeInFrames = Math.min(src.audio.fadeInFrames, u.duration);
        u.audio.fadeOutFrames = Math.min(src.audio.fadeOutFrames, u.duration);
        assertVideoSource(doc, u, ctx);
      } else if (updated.kind === "audio") {
        const u = updated as AudioClip;
        const src = clip as AudioClip;
        const spf = framesToSamples(1, doc.canvas.fps);
        u.sourceInSample = src.sourceInSample + delta * spf;
        u.keyframes = delta > 0 ? splitKeyframes(src.keyframes, delta) : addFramesToKeyframes(src.keyframes, -delta);
        u.fadeInFrames = Math.min(src.fadeInFrames, u.duration);
        u.fadeOutFrames = Math.min(src.fadeOutFrames, u.duration);
        assertAudioSource(doc, u, ctx);
      } else {
        updated.keyframes = delta > 0 ? splitKeyframes(clip.keyframes, delta) : addFramesToKeyframes(clip.keyframes, -delta);
      }
      assertKeyframesAllowed(updated, updated.keyframes);
      const updatedClips = track.clips.slice();
      updatedClips[(track.clips as AnyClip[]).findIndex((c) => c.id === clip.id)] = updated as never;
      (track.clips as AnyClip[]) = updatedClips;
      return;
    }
    case "clip.trimEnd": {
      const { track, clip } = findClip(doc, cmd.clipId);
      if (track.locked) invalid(`Track "${track.name}" is locked`, "TRACK_LOCKED");
      const delta = cmd.deltaFrames;
      if (!Number.isInteger(delta) || delta === 0) invalid("Trim delta must be a non-zero integer frame count");
      const updated = structuredClone(clip) as AnyClip;
      updated.duration = clip.duration + delta;
      assertTimelineBounds(doc, updated);
      assertNoOverlap(track, updated);
      updated.keyframes = clip.keyframes.filter((k) => k.at < updated.duration);
      if (updated.kind === "video") {
        const u = updated as VideoClip;
        const src = clip as VideoClip;
        u.audio.fadeInFrames = Math.min(src.audio.fadeInFrames, u.duration);
        u.audio.fadeOutFrames = Math.min(src.audio.fadeOutFrames, u.duration);
        assertVideoSource(doc, u, ctx);
      } else if (updated.kind === "audio") {
        const u = updated as AudioClip;
        const src = clip as AudioClip;
        u.fadeInFrames = Math.min(src.fadeInFrames, u.duration);
        u.fadeOutFrames = Math.min(src.fadeOutFrames, u.duration);
        assertAudioSource(doc, u, ctx);
      }
      const updatedClips = track.clips.slice();
      updatedClips[(track.clips as AnyClip[]).findIndex((c) => c.id === clip.id)] = updated as never;
      (track.clips as AnyClip[]) = updatedClips;
      return;
    }
    case "clip.split": {
      const { track, clip, index } = findClip(doc, cmd.clipId);
      if (track.locked) invalid(`Track "${track.name}" is locked`, "TRACK_LOCKED");
      const cut = cmd.atFrame - clip.start;
      if (!Number.isInteger(cut) || cut <= 0 || cut >= clip.duration) invalid("Split frame must be strictly inside the clip", "OUT_OF_BOUNDS");
      if (cmd.newId === clip.id || doc.tracks.some((t) => t.id === cmd.newId || t.clips.some((c) => c.id === cmd.newId))) invalid(`Duplicate id: ${cmd.newId}`, "DUPLICATE_ID");
      if (track.clips.length >= 300) invalid("Track clip limit reached");
      const left = structuredClone(clip) as AnyClip;
      const right = structuredClone(clip) as AnyClip;
      right.id = cmd.newId;
      right.start = cmd.atFrame;
      right.duration = clip.duration - cut;
      left.duration = cut;
      left.keyframes = leftSplitKeyframes(clip.keyframes, cut);
      right.keyframes = splitKeyframes(clip.keyframes, cut);
      if (clip.kind === "video") {
        const src = clip as VideoClip;
        const l = left as VideoClip;
        const r = right as VideoClip;
        const factor = masterFactor(doc.canvas.fps);
        r.sourceInFrame = src.sourceInFrame + cut * factor;
        l.audio.fadeOutFrames = 0;
        l.audio.fadeInFrames = Math.min(src.audio.fadeInFrames, l.duration);
        r.audio.fadeInFrames = 0;
        r.audio.fadeOutFrames = Math.min(src.audio.fadeOutFrames, r.duration);
        assertVideoSource(doc, l, ctx);
        assertVideoSource(doc, r, ctx);
      } else if (clip.kind === "audio") {
        const src = clip as AudioClip;
        const l = left as AudioClip;
        const r = right as AudioClip;
        const samples = framesToSamples(cut, doc.canvas.fps);
        r.sourceInSample = src.sourceInSample + samples;
        l.fadeOutFrames = 0;
        l.fadeInFrames = Math.min(src.fadeInFrames, l.duration);
        r.fadeInFrames = 0;
        r.fadeOutFrames = Math.min(src.fadeOutFrames, r.duration);
        assertAudioSource(doc, l, ctx);
        assertAudioSource(doc, r, ctx);
      }
      assertKeyframesAllowed(left, left.keyframes);
      assertKeyframesAllowed(right, right.keyframes);
      const clips = track.clips.slice();
      clips.splice(index, 1, left as never, right as never);
      (track.clips as AnyClip[]) = clips;
      return;
    }
    case "clip.setTransform": {
      const { clip } = findClip(doc, cmd.clipId);
      if (!isVisual(clip)) invalid("Audio clips do not have a transform", "WRONG_KIND");
      const parsed = TransformSchema.safeParse({ ...clip.transform, ...cmd.patch });
      if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? "Invalid transform");
      clip.transform = parsed.data;
      return;
    }
    case "clip.setEffects": {
      const { clip } = findClip(doc, cmd.clipId);
      if (!isVisual(clip) || clip.kind === "text" || clip.kind === "shape") invalid("This clip kind has no effects list", "WRONG_KIND");
      const parsed = z.array(EffectSchema).max(12).safeParse(cmd.effects);
      if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? "Invalid effects");
      clip.effects = parsed.data;
      return;
    }
    case "clip.setFit": {
      const { clip } = findClip(doc, cmd.clipId);
      if (clip.kind !== "video" && clip.kind !== "image") invalid("Only video and image clips have fit", "WRONG_KIND");
      clip.fit = cmd.fit;
      return;
    }
    case "clip.setCrop": {
      const { clip } = findClip(doc, cmd.clipId);
      if (clip.kind !== "video") invalid("Only video clips have crop", "WRONG_KIND");
      if (cmd.crop === null) delete clip.crop;
      else clip.crop = VideoClipSchema.shape.crop.parse(cmd.crop);
      return;
    }
    case "clip.setText": {
      const { clip } = findClip(doc, cmd.clipId);
      if (clip.kind !== "text") invalid("Only text clips have text/style", "WRONG_KIND");
      if (cmd.text !== undefined) {
        if (cmd.text.length > 2000) invalid("Text exceeds 2000 characters");
        clip.text = cmd.text;
      }
      if (cmd.style) {
        const parsed = TextStyleSchema.safeParse({ ...clip.style, ...cmd.style });
        if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? "Invalid text style");
        clip.style = parsed.data;
      }
      return;
    }
    case "clip.setShape": {
      const { clip } = findClip(doc, cmd.clipId);
      if (clip.kind !== "shape") invalid("Only shape clips support shape properties", "WRONG_KIND");
      const parsed = ShapeClipSchema.safeParse({ ...clip, ...cmd.patch });
      if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? "Invalid shape");
      Object.assign(clip, { width: parsed.data.width, height: parsed.data.height, fill: parsed.data.fill, cornerRadius: parsed.data.cornerRadius });
      return;
    }
    case "clip.setAudio": {
      const { clip } = findClip(doc, cmd.clipId);
      if (clip.kind !== "audio" && clip.kind !== "video") invalid("This clip has no audio properties", "WRONG_KIND");
      for (const k of ["fadeInFrames", "fadeOutFrames"] as const) {
        const v = cmd.patch[k];
        if (v !== undefined && (!Number.isInteger(v) || v < 0)) invalid("Fade lengths must be non-negative integers");
      }
      if (cmd.patch.gainDb !== undefined) {
        if (!Number.isFinite(cmd.patch.gainDb) || cmd.patch.gainDb < -96 || cmd.patch.gainDb > 24) invalid("Gain must be within [-96, 24] dB");
      }
      if (clip.kind === "audio") {
        const a = clip as AudioClip;
        if (cmd.patch.gainDb !== undefined) a.gainDb = cmd.patch.gainDb;
        if (cmd.patch.fadeInFrames !== undefined) a.fadeInFrames = Math.min(cmd.patch.fadeInFrames, a.duration);
        if (cmd.patch.fadeOutFrames !== undefined) a.fadeOutFrames = Math.min(cmd.patch.fadeOutFrames, a.duration);
      } else {
        const a = (clip as VideoClip).audio;
        if (cmd.patch.gainDb !== undefined) a.gainDb = cmd.patch.gainDb;
        if (cmd.patch.fadeInFrames !== undefined) a.fadeInFrames = Math.min(cmd.patch.fadeInFrames, clip.duration);
        if (cmd.patch.fadeOutFrames !== undefined) a.fadeOutFrames = Math.min(cmd.patch.fadeOutFrames, clip.duration);
      }
      return;
    }
    case "keyframe.upsert": {
      const { clip } = findClip(doc, cmd.clipId);
      const key = { ...cmd.keyframe };
      assertKeyframesAllowed(clip, [key]);
      clip.keyframes = clip.keyframes.filter((k) => !(k.property === key.property && k.at === key.at));
      clip.keyframes.push(key);
      clip.keyframes.sort((a, b) => a.at - b.at || a.property.localeCompare(b.property));
      return;
    }
    case "keyframe.remove": {
      const { clip } = findClip(doc, cmd.clipId);
      clip.keyframes = clip.keyframes.filter((k) => !(k.property === cmd.property && k.at === cmd.at));
      return;
    }
    default: {
      const never: never = cmd;
      return never;
    }
  }
}

const VideoTrackLike = z.object({ id: z.string(), type: z.literal("video"), name: z.string(), locked: z.boolean(), muted: z.boolean(), hidden: z.boolean(), clips: z.array(VisualClipSchema) });
const AudioTrackLike = z.object({ id: z.string(), type: z.literal("audio"), name: z.string(), locked: z.boolean(), muted: z.boolean(), gainDb: z.number(), clips: z.array(AudioClipSchema) });

export interface CommandResult {
  doc: ProjectDoc;
  forward: Patch[];
  inverse: Patch[];
}

/** Validates and applies one command without mutating the input document. */
export function applyCommand(base: ProjectDoc, cmd: EngineCommand, ctx: CommandContext = {}): CommandResult {
  // Never trust mutable inputs that may have been changed outside the engine.
  const start = structuredClone(base);
  const next = structuredClone(base);
  try {
    applyMut(next, cmd, ctx);
    assertAllIdsUnique(next);
    const parsed = ProjectDocSchema.safeParse(next);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      invalid(issue?.message ?? "Command produced an invalid document", "INVALID_DOCUMENT", issue?.path.join("."));
    }
    const [doc, forward, inverse] = produceWithPatches(start, () => parsed.data as ProjectDoc);
    return { doc, forward: forward as Patch[], inverse: inverse as Patch[] };
  } catch (error) {
    if (error instanceof EngineError) throw error;
    throw new EngineError("INVALID_DOCUMENT", error instanceof Error ? error.message : String(error));
  }
}

export { produceWithPatches, type Patch };
