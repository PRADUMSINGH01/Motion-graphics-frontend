import { z } from "zod";

/** 1 tick in the persisted video timebase is one project frame. */
export const PROJECT_FPS = [30, 60] as const;
export const MASTER_FPS = 60;
export const AUDIO_SAMPLE_RATE = 48_000;
export const MAX_REEL_SECONDS = 60;
export const CANVAS = { width: 1080, height: 1920 } as const;

const id = z.string().min(1).max(128);
const frame = z.number().int().min(0);
const finite = z.number().finite();

export const ProjectFpsSchema = z.union([z.literal(30), z.literal(60)]);
export type ProjectFps = z.infer<typeof ProjectFpsSchema>;

export const TransformSchema = z.object({
  x: finite.min(-4).max(5),
  y: finite.min(-4).max(5),
  scaleX: finite.min(0.01).max(32),
  scaleY: finite.min(0.01).max(32),
  rotationDeg: finite.min(-36000).max(36000),
  opacity: finite.min(0).max(1),
});
export type Transform = z.infer<typeof TransformSchema>;

export const DEFAULT_TRANSFORM: Transform = {
  x: 0.5,
  y: 0.5,
  scaleX: 1,
  scaleY: 1,
  rotationDeg: 0,
  opacity: 1,
};

export const EFFECT_TYPES = ["brightness", "contrast", "saturation", "grayscale"] as const;
export const EffectSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("brightness"), value: finite.min(-1).max(1) }),
  z.object({ type: z.literal("contrast"), value: finite.min(-1).max(1) }),
  z.object({ type: z.literal("saturation"), value: finite.min(-1).max(1) }),
  z.object({ type: z.literal("grayscale"), value: finite.min(0).max(1) }),
]);
export type Effect = z.infer<typeof EffectSchema>;

export const KEYFRAME_PROPERTIES = [
  "transform.x",
  "transform.y",
  "transform.scaleX",
  "transform.scaleY",
  "transform.rotationDeg",
  "transform.opacity",
  "audio.gainDb",
] as const;
export const KeyframePropertySchema = z.enum(KEYFRAME_PROPERTIES);
export type KeyframeProperty = z.infer<typeof KeyframePropertySchema>;
export const EASINGS = ["linear", "easeOut", "hold"] as const;
export const EasingSchema = z.enum(EASINGS);
export type Easing = z.infer<typeof EasingSchema>;
export const KeyframeSchema = z.object({
  property: KeyframePropertySchema,
  /** Clip-local project frame. */
  at: frame,
  value: finite,
  interp: EasingSchema,
});
export type Keyframe = z.infer<typeof KeyframeSchema>;

export const ClipAudioSchema = z.object({
  gainDb: finite.min(-96).max(24),
  fadeInFrames: frame,
  fadeOutFrames: frame,
});
export type ClipAudio = z.infer<typeof ClipAudioSchema>;
export const DEFAULT_CLIP_AUDIO: ClipAudio = { gainDb: 0, fadeInFrames: 0, fadeOutFrames: 0 };

const ClipBase = z.object({
  id,
  start: frame,
  duration: z.number().int().positive(),
  transform: TransformSchema,
  keyframes: z.array(KeyframeSchema),
});

export const CropSchema = z.object({
  left: finite.min(0).max(0.45),
  top: finite.min(0).max(0.45),
  right: finite.min(0).max(0.45),
  bottom: finite.min(0).max(0.45),
});
export type Crop = z.infer<typeof CropSchema>;

export const VideoClipSchema = ClipBase.extend({
  kind: z.literal("video"),
  assetId: id,
  /** Index of the first displayed frame in the normalized 60 fps edit master. */
  sourceInFrame: z.number().int().min(0),
  fit: z.enum(["cover", "contain"]),
  crop: CropSchema.optional(),
  effects: z.array(EffectSchema),
  audio: ClipAudioSchema,
});
export type VideoClip = z.infer<typeof VideoClipSchema>;

export const ImageClipSchema = ClipBase.extend({
  kind: z.literal("image"),
  assetId: id,
  fit: z.enum(["cover", "contain"]),
  effects: z.array(EffectSchema),
});
export type ImageClip = z.infer<typeof ImageClipSchema>;

export const TextStyleSchema = z.object({
  fontId: z.string().min(1).max(80),
  sizePx: finite.min(8).max(600),
  weight: z.number().int().min(100).max(900),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  strokeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable(),
  strokeWidthPx: finite.min(0).max(80),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable(),
  backgroundPaddingPx: finite.min(0).max(200),
  align: z.enum(["left", "center", "right"]),
});
export type TextStyle = z.infer<typeof TextStyleSchema>;
export const TextClipSchema = ClipBase.extend({
  kind: z.literal("text"),
  text: z.string().max(2000),
  style: TextStyleSchema,
});
export type TextClip = z.infer<typeof TextClipSchema>;

export const ShapeClipSchema = ClipBase.extend({
  kind: z.literal("shape"),
  shape: z.enum(["rectangle", "ellipse"]),
  width: finite.min(0.001).max(4),
  height: finite.min(0.001).max(4),
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  cornerRadius: finite.min(0).max(1),
});
export type ShapeClip = z.infer<typeof ShapeClipSchema>;

export const AudioClipSchema = z.object({
  id,
  kind: z.literal("audio"),
  assetId: id,
  start: frame,
  duration: z.number().int().positive(),
  /** Index of the first displayed sample in the 48 kHz audio master. */
  sourceInSample: z.number().int().min(0),
  gainDb: finite.min(-96).max(24),
  fadeInFrames: frame,
  fadeOutFrames: frame,
  keyframes: z.array(KeyframeSchema).refine((ks) => ks.every((k) => k.property === "audio.gainDb"), {
    message: "Audio clips only support audio.gainDb keyframes",
  }),
});
export type AudioClip = z.infer<typeof AudioClipSchema>;

export const VisualClipSchema = z.discriminatedUnion("kind", [
  VideoClipSchema,
  ImageClipSchema,
  TextClipSchema,
  ShapeClipSchema,
]);
export type VisualClip = z.infer<typeof VisualClipSchema>;
export type AnyClip = VisualClip | AudioClip;

const TrackBase = z.object({ id, name: z.string().max(120), locked: z.boolean(), muted: z.boolean() });
export const VideoTrackSchema = TrackBase.extend({
  type: z.literal("video"),
  hidden: z.boolean(),
  clips: z.array(VisualClipSchema).max(300),
});
export type VideoTrack = z.infer<typeof VideoTrackSchema>;
export const AudioTrackSchema = TrackBase.extend({
  type: z.literal("audio"),
  gainDb: finite.min(-96).max(24),
  clips: z.array(AudioClipSchema).max(300),
});
export type AudioTrack = z.infer<typeof AudioTrackSchema>;
export const TrackSchema = z.discriminatedUnion("type", [VideoTrackSchema, AudioTrackSchema]);
export type Track = z.infer<typeof TrackSchema>;

export const ProjectDocSchema = z
  .object({
    schemaVersion: z.literal(1),
    id,
    title: z.string().max(200),
    canvas: z.object({
      width: z.literal(CANVAS.width),
      height: z.literal(CANVAS.height),
      fps: ProjectFpsSchema,
      background: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    }),
    durationFrames: z.number().int().min(1).max(3600),
    tracks: z.array(TrackSchema).max(12),
  })
  .superRefine((doc, ctx) => {
    const maxFrames = doc.canvas.fps * MAX_REEL_SECONDS;
    if (doc.durationFrames > maxFrames) {
      ctx.addIssue({ code: z.ZodIssueCode.too_big, maximum: maxFrames, type: "number", inclusive: true, path: ["durationFrames"], message: `Project duration cannot exceed ${MAX_REEL_SECONDS}s (${maxFrames} frames)` });
    }
    const visual = doc.tracks.filter((t) => t.type === "video").length;
    const audio = doc.tracks.filter((t) => t.type === "audio").length;
    if (visual > 4) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tracks"], message: "At most 4 visual tracks are allowed" });
    if (audio > 2) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tracks"], message: "At most 2 audio tracks are allowed" });
    const ids = new Set<string>();
    for (const [ti, track] of doc.tracks.entries()) {
      if (ids.has(track.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tracks", ti, "id"], message: "Duplicate track id" });
      ids.add(track.id);
      const sorted = [...track.clips].sort((a, b) => a.start - b.start);
      let previousEnd = -1;
      for (const [ci, clip] of sorted.entries()) {
        const clipPath = ["tracks", ti, "clips", ci] as const;
        if (ids.has(clip.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...clipPath, "id"], message: "Duplicate clip id" });
        ids.add(clip.id);
        if (clip.start < previousEnd) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...clipPath, "start"], message: "Clips within a track must not overlap" });
        if (clip.start + clip.duration > doc.durationFrames) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...clipPath, "duration"], message: "Clip extends past project duration" });
        previousEnd = clip.start + clip.duration;
        if (clip.start + clip.duration > maxFrames) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...clipPath, "duration"], message: "Clip exceeds maximum reel duration" });
        for (const [ki, key] of clip.keyframes.entries()) {
          if (key.at >= clip.duration) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...clipPath, "keyframes", ki, "at"], message: "Keyframe lies outside clip" });
        }
        if (clip.kind === "video") {
          const factor = doc.canvas.fps === 30 ? 2 : 1;
          const lastSourceFrame = clip.sourceInFrame + (clip.duration - 1) * factor;
          if (!Number.isSafeInteger(lastSourceFrame)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...clipPath, "sourceInFrame"], message: "Invalid source span" });
        }
        if (clip.kind === "audio" && clip.keyframes.some((k) => k.property !== "audio.gainDb")) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...clipPath, "keyframes"], message: "Audio clips only support audio.gainDb keyframes" });
        }
      }
    }
  });
export type ProjectDoc = z.infer<typeof ProjectDocSchema>;

export function parseProject(input: unknown): ProjectDoc {
  return ProjectDocSchema.parse(input);
}

export function safeParseProject(input: unknown) {
  return ProjectDocSchema.safeParse(input);
}
