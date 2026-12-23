import {
  AUDIO_SAMPLE_RATE,
  MASTER_FPS,
  type AudioClip,
  type ProjectDoc,
  type ProjectFps,
  type VideoClip,
} from "@reel/protocol";

/** Number of 60 fps master frames advanced per project frame. */
export function masterFactor(projectFps: ProjectFps): 1 | 2 {
  return projectFps === 30 ? 2 : 1;
}

/** Exact number of 48 kHz samples in one project frame. */
export function samplesPerFrame(projectFps: ProjectFps): number {
  if (projectFps !== 30 && projectFps !== 60) throw new RangeError(`Unsupported project fps: ${projectFps}`);
  return AUDIO_SAMPLE_RATE / projectFps;
}

/** Samples per frame of the normalized 60 fps video master's embedded audio. */
export const MASTER_AUDIO_SAMPLES_PER_FRAME = AUDIO_SAMPLE_RATE / MASTER_FPS;

/**
 * Maps a project frame to the normalized 60 fps master frame shown by a video clip.
 * Returns null outside the clip's half-open interval.
 */
export function sourceFrameAt(clip: Pick<VideoClip, "start" | "duration" | "sourceInFrame">, projectFrame: number, projectFps: ProjectFps): number | null {
  const local = projectFrame - clip.start;
  if (local < 0 || local >= clip.duration) return null;
  return clip.sourceInFrame + local * masterFactor(projectFps);
}

/** Converts a project frame index to its exact 48 kHz timeline sample. */
export function frameToSample(frame: number, projectFps: ProjectFps): number {
  return frame * samplesPerFrame(projectFps);
}

/** Converts a project frame duration to whole 48 kHz samples. */
export function framesToSamples(frames: number, projectFps: ProjectFps): number {
  return frames * samplesPerFrame(projectFps);
}

/** Absolute master frame for a clip-local project frame. */
export function videoFrameAtLocal(clip: Pick<VideoClip, "sourceInFrame">, localFrame: number, projectFps: ProjectFps): number {
  return clip.sourceInFrame + localFrame * masterFactor(projectFps);
}

/** Absolute source sample for an audio clip-local sample offset. */
export function audioSampleAtLocal(clip: Pick<AudioClip, "sourceInSample">, localSample: number): number {
  return clip.sourceInSample + localSample;
}

/** Last master frame occupied by a video clip (inclusive). */
export function lastMasterFrame(clip: Pick<VideoClip, "duration" | "sourceInFrame">, projectFps: ProjectFps): number {
  return clip.sourceInFrame + (clip.duration - 1) * masterFactor(projectFps);
}

/** Last source sample occupied by an audio clip (inclusive). */
export function lastSourceSample(clip: Pick<AudioClip, "duration" | "sourceInSample">, projectFps: ProjectFps): number {
  return clip.sourceInSample + framesToSamples(clip.duration, projectFps) - 1;
}

export function maxDurationFrames(fps: ProjectFps, seconds: number): number {
  return fps * seconds;
}

export function projectDurationSeconds(doc: Pick<ProjectDoc, "durationFrames" | "canvas">): number {
  return doc.durationFrames / doc.canvas.fps;
}

/** Formats a project frame as HH:MM:SS:FF (non-drop-frame, 30/60 fps). */
export function formatTimecode(frame: number, fps: ProjectFps): string {
  const safe = Math.max(0, Math.floor(frame));
  const ff = safe % fps;
  const totalSeconds = Math.floor(safe / fps);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
}
