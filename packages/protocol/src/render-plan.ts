import type { Crop, Easing, Effect, Keyframe, ProjectFps, TextStyle, Transform } from "./project.js";

export interface ResolvedAudioKeyframe {
  /** Clip-local project frame. */
  at: number;
  valueDb: number;
  interp: Easing;
}

export interface AudioContribution {
  clipId: string;
  trackId: string;
  assetId: string;
  /** Timeline sample where this clip starts (48 kHz). */
  timelineStartSample: number;
  /** Number of samples contributed by this clip. */
  durationSamples: number;
  sourceInSample: number;
  /** Static clip + track gain in dB. */
  gainDb: number;
  fadeInSamples: number;
  fadeOutSamples: number;
  gainKeyframes: ResolvedAudioKeyframe[];
}

interface LayerBase {
  clipId: string;
  trackId: string;
  /** Zero-based paint order across visible video tracks. */
  zIndex: number;
  /** Clip-local project frame. */
  localFrame: number;
  transform: Transform;
  opacity: number;
}

export interface VideoRenderLayer extends LayerBase {
  kind: "video";
  assetId: string;
  /** Frame index in the normalized 60 fps preview proxy or edit master. */
  sourceFrame: number;
  fit: "cover" | "contain";
  crop?: Crop;
  effects: Effect[];
}
export interface ImageRenderLayer extends LayerBase {
  kind: "image";
  assetId: string;
  fit: "cover" | "contain";
  effects: Effect[];
}
export interface TextRenderLayer extends LayerBase {
  kind: "text";
  text: string;
  style: TextStyle;
}
export interface ShapeRenderLayer extends LayerBase {
  kind: "shape";
  shape: "rectangle" | "ellipse";
  width: number;
  height: number;
  fill: string;
  cornerRadius: number;
}
export type RenderLayer = VideoRenderLayer | ImageRenderLayer | TextRenderLayer | ShapeRenderLayer;

/**
 * The complete, deterministic description of one timeline frame.
 * Source quality (proxy vs master) is supplied by the plan's `sourceSet` at render time.
 */
export interface RenderPlan {
  frame: number;
  fps: ProjectFps;
  durationFrames: number;
  canvas: { width: number; height: number; background: string };
  layers: RenderLayer[];
  audio: AudioContribution[];
}

export type AudioSourceQuality = "preview" | "master";
export interface SourceSelection {
  quality: AudioSourceQuality;
}

export type KeyframeInput = Keyframe;
