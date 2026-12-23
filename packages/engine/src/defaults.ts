import {
  DEFAULT_CLIP_AUDIO,
  DEFAULT_TRANSFORM,
  type AudioClip,
  type AudioTrack,
  type ImageClip,
  type ProjectDoc,
  type ProjectFps,
  type ShapeClip,
  type TextClip,
  type VideoClip,
  type VideoTrack,
} from "@reel/protocol";

export function newProject(opts: { id: string; title?: string; fps?: ProjectFps; durationFrames?: number }): ProjectDoc {
  const fps = opts.fps ?? 30;
  return {
    schemaVersion: 1,
    id: opts.id,
    title: opts.title ?? "Untitled reel",
    canvas: { width: 1080, height: 1920, fps, background: "#000000" },
    durationFrames: opts.durationFrames ?? fps * 60,
    tracks: [makeVideoTrack("trk_v_main", "Main"), makeAudioTrack("trk_a_music", "Music")],
  };
}

export function makeVideoTrack(id: string, name = "Video"): VideoTrack {
  return { id, type: "video", name, locked: false, muted: false, hidden: false, clips: [] };
}

export function makeAudioTrack(id: string, name = "Audio", gainDb = 0): AudioTrack {
  return { id, type: "audio", name, locked: false, muted: false, gainDb, clips: [] };
}

export function makeVideoClip(opts: { id: string; assetId: string; start?: number; duration: number; sourceInFrame?: number }): VideoClip {
  return {
    id: opts.id,
    kind: "video",
    assetId: opts.assetId,
    start: opts.start ?? 0,
    duration: opts.duration,
    sourceInFrame: opts.sourceInFrame ?? 0,
    fit: "cover",
    transform: { ...DEFAULT_TRANSFORM },
    effects: [],
    audio: { ...DEFAULT_CLIP_AUDIO },
    keyframes: [],
  };
}

export function makeImageClip(opts: { id: string; assetId: string; start?: number; duration?: number }): ImageClip {
  return {
    id: opts.id,
    kind: "image",
    assetId: opts.assetId,
    start: opts.start ?? 0,
    duration: opts.duration ?? 90,
    fit: "contain",
    transform: { ...DEFAULT_TRANSFORM },
    effects: [],
    keyframes: [],
  };
}

export function makeAudioClip(opts: { id: string; assetId: string; start?: number; duration: number; sourceInSample?: number }): AudioClip {
  return {
    id: opts.id,
    kind: "audio",
    assetId: opts.assetId,
    start: opts.start ?? 0,
    duration: opts.duration,
    sourceInSample: opts.sourceInSample ?? 0,
    gainDb: 0,
    fadeInFrames: 0,
    fadeOutFrames: 0,
    keyframes: [],
  };
}

export function makeTextClip(opts: { id: string; text: string; start?: number; duration?: number }): TextClip {
  return {
    id: opts.id,
    kind: "text",
    start: opts.start ?? 0,
    duration: opts.duration ?? 75,
    text: opts.text,
    style: {
      fontId: "Arial",
      sizePx: 100,
      weight: 800,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeWidthPx: 4,
      backgroundColor: null,
      backgroundPaddingPx: 0,
      align: "center",
    },
    transform: { ...DEFAULT_TRANSFORM, y: 0.2 },
    keyframes: [],
  };
}

export function makeShapeClip(opts: { id: string; shape?: "rectangle" | "ellipse"; start?: number; duration?: number }): ShapeClip {
  return {
    id: opts.id,
    kind: "shape",
    shape: opts.shape ?? "rectangle",
    start: opts.start ?? 0,
    duration: opts.duration ?? 60,
    width: 0.6,
    height: 0.08,
    fill: "#FF4D67",
    cornerRadius: 0.5,
    transform: { ...DEFAULT_TRANSFORM, y: 0.82 },
    keyframes: [],
  };
}
