import { describe, expect, it } from "vitest";
import {
  ProjectDocSchema,
  parseProject,
  type AudioClip,
  type ProjectDoc,
  type VideoClip,
} from "@reel/protocol";
import {
  EngineError,
  EngineHistory,
  applyCommand,
  contributionGainAtSample,
  easeValue,
  evaluate,
  fadeEnvelope,
  formatTimecode,
  framesToSamples,
  makeAudioClip,
  makeAudioTrack,
  makeTextClip,
  makeVideoClip,
  makeVideoTrack,
  newProject,
  resolveContributionGainDb,
  resolveProperty,
  sourceFrameAt,
  splitKeyframes,
} from "./index.js";

const ctx = { masterFrames: { "ast-v": 3600 }, audioSamples: { "ast-a": 3_000_000 } };

function projectWithVideo(fps: 30 | 60 = 30): { doc: ProjectDoc; clip: VideoClip } {
  const doc = newProject({ id: "prj-test", fps });
  const clip = makeVideoClip({ id: "clp-v", assetId: "ast-v", duration: fps === 30 ? 120 : 240 });
  const added = applyCommand(doc, { type: "clip.add", trackId: "trk_v_main", clip }, ctx);
  return { doc: added.doc, clip };
}

describe("integer time model", () => {
  it("maps 30 fps projects onto every second 60 fps master frame", () => {
    const clip = { start: 10, duration: 5, sourceInFrame: 90 };
    expect(sourceFrameAt(clip, 10, 30)).toBe(90);
    expect(sourceFrameAt(clip, 11, 30)).toBe(92);
    expect(sourceFrameAt(clip, 14, 30)).toBe(98);
    expect(sourceFrameAt(clip, 15, 30)).toBeNull();
    expect(sourceFrameAt(clip, 9, 30)).toBeNull();
  });

  it("keeps source frame offset integral when splitting at either project rate", () => {
    for (const fps of [30, 60] as const) {
      const { doc } = projectWithVideo(fps);
      const cut = fps === 30 ? 45 : 91;
      const { doc: split } = applyCommand(doc, { type: "clip.split", clipId: "clp-v", atFrame: cut, newId: "clp-v2" }, ctx);
      const [left, right] = split.tracks[0]!.clips as VideoClip[];
      expect(left!.sourceInFrame).toBe(0);
      expect(right!.sourceInFrame).toBe(cut * (fps === 30 ? 2 : 1));
      const lastLeft = sourceFrameAt(left!, cut - 1, fps)!;
      const firstRight = sourceFrameAt(right!, cut, fps)!;
      expect(firstRight - lastLeft).toBe(fps === 30 ? 2 : 1);
    }
  });

  it("maps audio frames and trims to whole 48 kHz sample counts", () => {
    expect(framesToSamples(30, 30)).toBe(48_000);
    expect(framesToSamples(30, 60)).toBe(24_000);
    let doc = newProject({ id: "prj-a", fps: 30 });
    const audio = makeAudioClip({ id: "clp-a", assetId: "ast-a", duration: 1800, sourceInSample: 16_000 });
    doc = applyCommand(doc, { type: "clip.add", trackId: "trk_a_music", clip: audio }, ctx).doc;
    doc = applyCommand(doc, { type: "clip.trimStart", clipId: "clp-a", deltaFrames: 15 }, ctx).doc;
    let a = doc.tracks[1]!.clips[0] as AudioClip;
    expect(a.start).toBe(15);
    expect(a.duration).toBe(1785);
    expect(a.sourceInSample).toBe(16_000 + 15 * 1600);
    doc = applyCommand(doc, { type: "clip.split", clipId: "clp-a", atFrame: 105, newId: "clp-a2" }, ctx).doc;
    const right = doc.tracks[1]!.clips.find((c) => c.id === "clp-a2") as AudioClip;
    expect(right.start).toBe(105);
    expect(right.duration).toBe(1695);
    expect(right.sourceInSample).toBe(16_000 + 105 * 1600);
  });

  it("formats non-drop timecode", () => {
    expect(formatTimecode(0, 30)).toBe("00:00:00:00");
    expect(formatTimecode(1799, 30)).toBe("00:00:59:29");
    expect(formatTimecode(3600, 60)).toBe("00:01:00:00");
  });
});

describe("deterministic evaluation", () => {
  it("applies keyframe easing and holds floors/ceiling at base/end values", () => {
    expect(easeValue(0.5, "linear")).toBe(0.5);
    expect(easeValue(0.5, "easeOut")).toBeCloseTo(0.875);
    expect(easeValue(0.999, "hold")).toBe(0);
    const keys = [
      { property: "transform.scaleX" as const, at: 10, value: 2.0, interp: "easeOut" as const },
      { property: "transform.scaleX" as const, at: 20, value: 4.0, interp: "hold" as const },
      { property: "transform.scaleX" as const, at: 30, value: 4.0, interp: "linear" as const },
    ];
    expect(resolveProperty(1, keys, "transform.scaleX", 0)).toBe(1);
    expect(resolveProperty(1, keys, "transform.scaleX", 15)).toBeCloseTo(3.75);
    expect(resolveProperty(1, keys, "transform.scaleX", 25)).toBe(4);
    expect(resolveProperty(1, keys, "transform.scaleX", 30)).toBe(4);
    expect(resolveProperty(1, keys, "transform.scaleX", 999)).toBe(4);
  });

  it("produces an immutable plan with resolved transform, fade and proxy source frame", () => {
    let { doc } = projectWithVideo(30);
    doc = applyCommand(doc, { type: "clip.setTransform", clipId: "clp-v", patch: { scaleX: 1.2, opacity: 0.8 } }, ctx).doc;
    doc = applyCommand(doc, { type: "clip.setAudio", clipId: "clp-v", patch: { fadeInFrames: 6, fadeOutFrames: 12, gainDb: -3 } }, ctx).doc;
    doc = applyCommand(doc, { type: "keyframe.upsert", clipId: "clp-v", keyframe: { property: "transform.scaleX", at: 10, value: 2, interp: "easeOut" } }, ctx).doc;
    doc = applyCommand(doc, { type: "keyframe.upsert", clipId: "clp-v", keyframe: { property: "transform.scaleX", at: 30, value: 3, interp: "hold" } }, ctx).doc;
    const before = structuredClone(doc);
    const plan = evaluate(doc, 13);
    expect(doc).toEqual(before);
    expect(plan.frame).toBe(13);
    expect(plan.layers).toHaveLength(1);
    const layer = plan.layers[0]!;
    expect(layer.kind).toBe("video");
    if (layer.kind !== "video") throw new Error("expected video layer");
    expect(layer.localFrame).toBe(13);
    expect(layer.sourceFrame).toBe(26);
    expect(layer.opacity).toBeCloseTo(0.8);
    expect(layer.transform.scaleX).toBeGreaterThan(2);
    expect(layer.transform.scaleX).toBeLessThan(3);
    expect(layer.transform.scaleX).toBeCloseTo(2 + (1 - Math.pow(1 - 0.15, 3)), 6);
    expect(plan.audio).toHaveLength(1);
    expect(plan.audio[0]).toMatchObject({ assetId: "ast-v", sourceInSample: 0, gainDb: -3, fadeInSamples: 6 * 1600, fadeOutSamples: 12 * 1600 });
  });

  it("drops hidden layers and muted audio without decoding or scheduling", () => {
    let { doc } = projectWithVideo(60);
    doc = applyCommand(doc, { type: "track.set", trackId: "trk_v_main", hidden: true }, ctx).doc;
    expect(evaluate(doc, 0).layers).toHaveLength(0);
    expect(evaluate(doc, 0).audio).toHaveLength(1);
    doc = applyCommand(doc, { type: "track.set", trackId: "trk_v_main", muted: true }, ctx).doc;
    expect(evaluate(doc, 0).audio).toHaveLength(0);
  });

  it("renders vector layers above video in array order", () => {
    let { doc } = projectWithVideo(30);
    doc = applyCommand(doc, { type: "track.add", track: makeVideoTrack("trk_v_overlay", "Overlay") }, ctx).doc;
    const title = makeTextClip({ id: "clp-title", text: "Launch day", start: 10, duration: 30 });
    doc = applyCommand(doc, { type: "clip.add", trackId: "trk_v_overlay", clip: title }, ctx).doc;
    const plan = evaluate(doc, 12);
    expect(plan.layers.map((l) => l.kind)).toEqual(["video", "text"]);
    expect(plan.layers[1]!.zIndex).toBe(1);
  });

  it("applies fades, dB gain, and keyframed gain at samples", () => {
    expect(fadeEnvelope(0, 100, 10, 10)).toBe(0);
    expect(fadeEnvelope(5, 100, 10, 10)).toBe(0.5);
    expect(fadeEnvelope(50, 100, 10, 10)).toBe(1);
    expect(fadeEnvelope(99, 100, 10, 10)).toBe(0);
    let doc = newProject({ id: "prj-g", fps: 30 });
    const audio = makeAudioClip({ id: "clp-a", assetId: "ast-a", duration: 60, sourceInSample: 0 });
    audio.fadeInFrames = 6;
    audio.gainDb = -6;
    doc = applyCommand(doc, { type: "clip.add", trackId: "trk_a_music", clip: audio }, ctx).doc;
    doc = applyCommand(doc, { type: "keyframe.upsert", clipId: "clp-a", keyframe: { property: "audio.gainDb", at: 0, value: 0, interp: "linear" } }, ctx).doc;
    doc = applyCommand(doc, { type: "keyframe.upsert", clipId: "clp-a", keyframe: { property: "audio.gainDb", at: 30, value: 6, interp: "hold" } }, ctx).doc;
    const c = evaluate(doc, 0).audio[0]!;
    expect(resolveContributionGainDb(c, 0)).toBeCloseTo(-6);
    expect(resolveContributionGainDb(c, 15)).toBeCloseTo(-3);
    expect(resolveContributionGainDb(c, 30)).toBeCloseTo(0);
    expect(contributionGainAtSample(c, 0, 30)).toBe(0);
    expect(contributionGainAtSample(c, 3 * 1600, 30)).toBeCloseTo(0.5 * Math.pow(10, -5.4 / 20), 5);
    expect(contributionGainAtSample(c, 15 * 1600, 30)).toBeCloseTo(Math.pow(10, -3 / 20), 5);
  });

  it("rejects invalid frames and impossible projects", () => {
    const { doc } = projectWithVideo(30);
    expect(() => evaluate(doc, 1.5)).toThrow();
    expect(() => parseProject({ ...doc, durationFrames: 1801 })).toThrow();
    expect(() => parseProject({ ...doc, durationFrames: 1 })).toThrow();
    expect(ProjectDocSchema.safeParse(doc).success).toBe(true);
  });
});

describe("commands, invariants, and undo/redo", () => {
  it("undo followed by redo reproduces the exact document across a multi-command workflow", () => {
    const history = new EngineHistory();
    let doc = newProject({ id: "prj-h", fps: 30 });
    const run = (cmd: Parameters<typeof applyCommand>[1]) => { doc = history.execute(doc, cmd, ctx).doc; };
    const clip = makeVideoClip({ id: "clp-v", assetId: "ast-v", duration: 120 });
    run({ type: "clip.add", trackId: "trk_v_main", clip });
    run({ type: "clip.trimStart", clipId: "clp-v", deltaFrames: 10 });
    run({ type: "clip.move", clipId: "clp-v", start: 20 });
    run({ type: "clip.split", clipId: "clp-v", atFrame: 60, newId: "clp-v2" });
    run({ type: "clip.setTransform", clipId: "clp-v2", patch: { scaleX: 1.5, x: 0.4 } });
    const snapshot = structuredClone(doc);
    for (let i = 0; i < 5; i++) doc = history.undo(doc);
    expect(doc.tracks[0]!.clips).toHaveLength(0);
    for (let i = 0; i < 5; i++) doc = history.redo(doc);
    expect(doc).toEqual(snapshot);
    expect(history.state).toMatchObject({ canUndo: true, canRedo: false, undoDepth: 5 });
  });

  it("rejects overlap, out-of-range trims, locked tracks, and wrong kind", () => {
    const { doc } = projectWithVideo(30);
    expect(() => applyCommand(doc, { type: "clip.add", trackId: "trk_v_main", clip: makeVideoClip({ id: "clp-overlap", assetId: "ast-v", start: 100, duration: 30 }) }, ctx)).toThrowError(EngineError);
    try { applyCommand(doc, { type: "clip.add", trackId: "trk_v_main", clip: makeVideoClip({ id: "clp-overlap", assetId: "ast-v", start: 100, duration: 30 }) }, ctx); } catch (e) { expect((e as EngineError).code).toBe("OVERLAP"); }
    const moved = applyCommand(doc, { type: "clip.move", clipId: "clp-v", start: 10 }, ctx).doc;
    try { applyCommand(moved, { type: "clip.trimStart", clipId: "clp-v", deltaFrames: -1 }, ctx); } catch (e) { expect((e as EngineError).code).toBe("SOURCE_OUT_OF_BOUNDS"); }
    try { applyCommand(doc, { type: "clip.add", trackId: "trk_a_music", clip: makeVideoClip({ id: "bad", assetId: "ast-v", duration: 10 }) }, ctx); } catch (e) { expect((e as EngineError).code).toBe("WRONG_KIND"); }
    try { applyCommand(doc, { type: "clip.trimEnd", clipId: "clp-v", deltaFrames: 10_000 }, ctx); } catch (e) { expect((e as EngineError).code).toBe("OUT_OF_BOUNDS"); }
    const locked = applyCommand(doc, { type: "track.set", trackId: "trk_v_main", locked: true }, ctx).doc;
    try { applyCommand(locked, { type: "clip.remove", clipId: "clp-v" }, ctx); } catch (e) { expect((e as EngineError).code).toBe("TRACK_LOCKED"); }
    expect(parseProject(doc)).toEqual(doc);
  });

  it("enforces source media limits while extending trims", () => {
    const { doc } = projectWithVideo(30);
    const limited = { masterFrames: { "ast-v": 300 }, audioSamples: { "ast-a": 0 } };
    // Existing clip occupies master frames 0..238. Extending by one project frame needs 240..241.
    const extended = applyCommand(doc, { type: "clip.trimEnd", clipId: "clp-v", deltaFrames: 30 }, limited);
    const clip = extended.doc.tracks[0]!.clips[0] as VideoClip;
    expect(clip.duration).toBe(150);
    expect(() => applyCommand(extended.doc, { type: "clip.trimEnd", clipId: "clp-v", deltaFrames: 2 }, limited)).toThrowError(EngineError);
  });

  it("preserves animated value across splits using inherited keyframes", () => {
    const keys = [
      { property: "transform.opacity" as const, at: 10, value: 1, interp: "linear" as const },
      { property: "transform.opacity" as const, at: 30, value: 0.2, interp: "hold" as const },
    ];
    const right = splitKeyframes(keys, 20);
    expect(right[0]).toMatchObject({ at: 0, value: 0.6, interp: "linear" });
    expect(right[1]).toMatchObject({ at: 10, value: 0.2, interp: "hold" });
    let { doc } = projectWithVideo(30);
    doc = applyCommand(doc, { type: "clip.setTransform", clipId: "clp-v", patch: { opacity: 1 } }, ctx).doc;
    for (const k of keys) doc = applyCommand(doc, { type: "keyframe.upsert", clipId: "clp-v", keyframe: k }, ctx).doc;
    const original = evaluate(doc, 35).layers[0]!.opacity;
    const split = applyCommand(doc, { type: "clip.split", clipId: "clp-v", atFrame: 35, newId: "clp-right" }, ctx).doc;
    expect(evaluate(split, 34).layers[0]!.opacity).toBeCloseTo(evaluate(doc, 34).layers[0]!.opacity ?? 0);
    expect(evaluate(split, 35).layers[0]!.opacity).toBeCloseTo(original ?? 0);
    expect(evaluate(split, 39).layers[0]!.opacity).toBeCloseTo(evaluate(doc, 39).layers[0]!.opacity ?? 0);
  });
});
