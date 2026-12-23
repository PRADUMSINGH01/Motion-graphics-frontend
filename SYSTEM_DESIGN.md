# Reel Editor — System Design & Build Blueprint

**Status:** Proposed v1 blueprint · **Scope:** a fast, browser-based editor for single-user 60-second reels  
**Primary output:** vertical 1080 × 1920 MP4 at 30 or 60 fps  
**Default stack:** TypeScript, React, WebCodecs, WebGL2, Web Audio, Node.js, PostgreSQL, Redis, FFmpeg, S3-compatible object storage

> **The core idea:** make the browser the editing *and* rendering machine, and use the cloud to store, normalize, and protect media. A single headless editing engine drives both the interactive preview and the final export, so what the creator sees is produced by the same code that writes the MP4. No network round trip sits in the edit or playback loop.

---

## 1. Executive summary

Reel editing is short, iterative, and tactile. The product wins or loses on three speeds: **how fast an edit appears**, **how fast the preview responds**, and **how long the export takes**. A traditional "upload → edit on server → wait for render" architecture fails the first two. A pure browser prototype using `<video>` tags and `MediaRecorder` fails frame accuracy and export reliability.

This blueprint combines the strengths of both:

1. **Desktop Chromium is the workstation.** Canvas preview, scrubbing, audio playback, undo/redo, and final MP4 export all happen locally at offline speed where hardware allows.
2. **Cloud is the media backbone.** Direct-to-object-store uploads feed an FFmpeg ingest pipeline that turns arbitrary phone footage into uniform, browser-friendly derivatives: a high-quality edit master, a small-low-latency preview proxy, normalized audio, waveforms, and thumbnails.
3. **One engine, two execution modes.** `evaluate(projectSnapshot, frame)` is a pure function. Preview runs it against proxies on a real-time clock; export runs it against edit masters frame by frame, as fast as the machine allows. No second renderer, no preview/export feature drift.
4. **Small, boring backend.** A modular monolith plus Postgres, Redis, object storage, and stateless media workers is enough. Real-time collaboration, a GPU render farm, and microservices are deliberately deferred.

### The blueprint on one page

```mermaid
flowchart LR
  subgraph Client["Creator's browser - local-first workstation"]
    UI["React UI"] --> CORE["Headless editor core<br/>document, commands, undo"]
    CORE --> PREV["Preview pipeline<br/>WebCodecs + WebGL2 + Web Audio"]
    CORE --> EXP["Local export pipeline<br/>offline frame loop + encoders"]
    CORE <--> LOCAL[("IndexedDB + OPFS")]
  end

  subgraph Cloud["Cloud platform"]
    API["API - modular monolith"]
    DB[("PostgreSQL")]
    Q[("Redis job queue")]
    OBJ[("Private object storage + CDN")]
    ING["Media ingest workers<br/>FFmpeg"]
    API --> DB
    API --> Q
    Q --> ING
    ING --> OBJ
    ING --> DB
    API --> OBJ
  end

  UI -->|"REST + presigned multipart upload"| API
  PREV -->|"signed range reads"| OBJ
  EXP -->|"signed range reads"| OBJ
  EXP -->|"MP4 download"| UI
```

### How the blueprint delivers "fast"

| Perceived slowness | Design response |
|---|---|
| A cut or drag feels laggy | Every edit is local, synchronous state; network sync and persistence are off the interaction path. Drags use a transient overlay and commit once on pointer-up. |
| Scrubbing sticks | Half-resolution proxies with a keyframe every ~0.5 s, no B-frames, decode-from-nearest-keyframe with bounded work, stale-seek cancellation, and a small GPU frame cache. |
| Audio and video drift | One authoritative output clock. Audio is scheduled on the Web Audio clock; video drops or repeats frames to follow it and never time-stretches sound. |
| Export takes minutes | Export is not tied to real time. It steps frames as fast as decode → GPU composite → hardware encode allows, with backpressure and no UI work in the loop. |
| Import blocks the user | Direct parallel multipart upload and background ingest. Preview becomes usable as soon as fast preview derivatives exist; export waits only for the edit masters. |
| Autosave jank | The project document is small. Writes go to IndexedDB immediately and sync to the cloud debounced in the background with optimistic-concurrency checks. |

---

## 2. Scope, assumptions, and success targets

### 2.1 Product scope for v1

**Output contract**

| Property | v1 contract |
|---|---|
| Canvas | Vertical 9:16, 1080 × 1920, SDR |
| Frame rate | 30 or 60 fps, chosen at project creation |
| Maximum duration | 60 s: 1,800 frames at 30 fps or 3,600 frames at 60 fps. Enforced in the engine and on the server. |
| File | MP4, H.264 High profile 8-bit 4:2:0, BT.709, AAC-LC 48 kHz stereo, `faststart` (moov atom first) |
| Default bitrate starting points | ~10 Mbps at 1080p30, ~16 Mbps at 1080p60, audio 192 kbps. Tune against a device test matrix. |
| Draft export | 720 × 1280, same codecs; higher speed, lower bitrate |

**Must work in v1**

- Email or OAuth sign-in, one personal workspace per user, project create/open/rename/duplicate/delete.
- Upload video, images, and audio. Imports up to 4K / 60 fps SDR 8-bit sources; VFR sources are conformed at ingest.
- A media library with upload/processing progress, retry on failure, and instant reuse of ready assets.
- Timeline with a bounded set of layers: up to four visual layers (video, image, text, sticker/shape) and two audio tracks, at least one of each always present. Export must handle the worst allowed combination.
- Non-destructive edits: add, delete, duplicate, move with snapping, trim either edge, split at playhead, reorder/layer changes, set clip and track properties.
- Text overlays with bundled fonts, Unicode shaping (including Indic scripts via browser text shaping), fill, stroke, background, alignment, and transforms. Fonts are pinned by content hash.
- Video/image transforms — position, scale, rotation, opacity, fit/crop, fades — and basic color filters. Keyframes for transform, opacity, and volume with linear, eased, and hold interpolation.
- Audio clip and track gain, fade in/out, mute, waveform display, and a master safety limiter.
- Frame-accurate playback and export, undo/redo, local autosave, cloud sync status, and named version history.
- Local export to MP4 on supported desktop Chrome/Edge, with clear capability gating and recoverable errors.

**Explicitly deferred**

| Deferred | Why / when |
|---|---|
| Real-time multiplayer editing and comments | Adds CRDT, presence, and conflict UX. Keep IDs and commands collaboration-friendly; revisit after single-user retention is proven. |
| Mobile/touch editing, Safari/Firefox export | Different performance and codec constraints. Ship desktop Chromium first; add browsers as capability and test coverage allow. |
| HDR, 10-bit, log/RAW, ProRes, 4K or 120 fps output | Requires a color-managed wider pipeline and much heavier encode. v1 tone-maps nothing: HDR inputs are rejected with a clear message. |
| Speed ramps, reverse, variable retiming | Mapping is straightforward to add to the time module, but curves, pitch handling, and audio behavior need dedicated design. |
| Picture-in-picture masks, chroma key, background removal, object tracking | WebGL shader/ML features with separate quality and performance work. |
| Real cross-dissolves and multi-clip transitions | v1 ships opacity fades and dip-to-black. Handle-requiring transitions arrive with explicit transition nodes. |
| Server-side final rendering, AI captions, silence removal, templates, stock library | Phase 2–3. Auto-captions are the first AI feature to add after the core is stable. |

**Input formats accepted at the edge:** SDR 8-bit video in MP4/MOV/M4V, including phone H.264 and HEVC; JPEG/PNG/WebP images; and M4A/MP3/WAV audio. Other codecs are not advertised for v1. Validation failures are specific and actionable, never silent.

**Reference client:** a 2021-or-newer laptop with integrated GPU, 16 GB RAM, current stable Chrome or Edge. Performance targets below are measured on this class of machine on AC power, with hardware acceleration enabled. Support is a runtime capability decision, not a user-agent sniff.

### 2.2 Performance and reliability targets

These are **engineering budgets to validate in the first two weeks**, not marketing guarantees. Each has an owner and appears on a dashboard before private beta.

| Area | Target on reference hardware | How it is measured |
|---|---|---|
| Codec support | ≥ 90% of tested target laptops pass the local export self-test; unsupported devices are cleanly gated | Capability probe results by GPU/driver/browser |
| Timeline interaction | Command applied and visible p95 < 50 ms; no edit action blocks the main thread > 50 ms | Custom marks + long-task observer |
| Scrubbing | Seek-to-displayed-frame p95 < 120 ms for a proxy seek; latest input wins during rapid scrub | Instrumented decoder and present timestamps |
| Playback | p95 presentation jitter < 1 frame; < 2% dropped video frames after 1 s warm-up; zero audio underruns | Frame counter, dropped-frame count, audio diagnostics |
| Project open | < 2 s warm, < 4 s cold on broadband for the reference 60 s project | Navigation/resource timing |
| Autosave | Local p95 < 100 ms after last edit; cloud p95 < 2 s on healthy broadband | Engine commit marks and API timing |
| Ingest readiness | Preview derivatives ready p95 ≤ 30 s for a 60 s 1080p30 H.264 upload; edit master p95 ≤ 90 s for transcodes; remux path much faster | Queue timestamps from upload completion to asset state |
| Local export | 60 s at 1080p30 completes in ≤ 60 s wall time; 1080p60 in ≤ 90 s; output passes integrity checks | Export telemetry, per-device percentiles |
| Memory | Typical project under 1.5 GB tab memory after 15 minutes of editing; caches bounded and evictions verified | Chrome memory tooling and heap snapshots |
| Reliability | No lost edits after local-save acknowledgement; a hard crash loses at most the last in-flight autosave window (< 250 ms). Export failure is reported with a reason and never leaves a corrupt "success" file. | Fault-injection suite |

Unless a row says otherwise, interactive budgets use the **reference project**: 60 s, 1080 × 1920 at 30 fps, four active visual layers and two audio layers, using proxies at preview resolution. A 60 fps project may lower preview resolution adaptively to hold the no-drift, zero-underrun contract; its export is still frame-complete at 1080 × 1920 and held to the export target.

> **Kill criterion for the architecture:** if Phase 0 shows that the target hardware cannot preview and export 1080p30 reliably at these budgets, keep the same document and API contracts but move final export to a server renderer before building extensive UI. Do not ship a slow local export path and patch it later.

---

## 3. Architecture at a glance

### 3.1 System context

```mermaid
flowchart TB
  subgraph Browser["Desktop browser"]
    direction TB
    UI["React UI shell<br/>library, inspector, timeline chrome"]
    CORE["@reel/engine<br/>pure TS - document, commands, time, render-plan"]
    PLAY["Playback controller"]
    PREVIEW["Preview worker - one owner of its render resources<br/>mp4box.js demux + WebCodecs VideoDecoder + WebGL2 OffscreenCanvas<br/>VideoFrames are uploaded to textures and closed here"]
    AUD["Web Audio preview graph + limiter"]
    MIX["Offline audio mix in the audio realm<br/>OfflineAudioContext + shared limiter"]
    EXP["Export worker - independent render context<br/>own decoders + WebGL2 compositor + VideoEncoder + MP4 muxer"]
    STORE[("IndexedDB: doc, undo, prefs<br/>OPFS: media cache and output")]

    UI -->|"commands / intents"| CORE
    CORE -->|"immutable snapshots + selectors"| UI
    CORE --> PLAY
    CORE --> STORE
    PLAY -->|"frame targets"| PREVIEW
    PLAY --> AUD
    PREVIEW -->|"signed GETs / Range requests"| CDN
    MIX -->|"48 kHz PCM chunks"| EXP
    EXP --> STORE
    EXP -->|"signed reads for masters"| CDN
  end

  subgraph Backend["Cloud platform"]
    CDN["CDN edge for signed media"]
    EDGE["API gateway / load balancer"]
    API["API service - modular monolith"]
    PG[("PostgreSQL")]
    REDIS[("Redis / BullMQ")]
    OBJ[("Private S3-compatible object store")]
    WORK["Ingest workers - FFmpeg"]
    EDGE --> API
    API --> PG
    API --> REDIS
    REDIS --> WORK
    WORK --> PG
    WORK --> OBJ
    API --> OBJ
  end

  UI -->|"HTTPS JSON"| EDGE
  UI -->|"presigned multipart upload"| OBJ
  CDN --> OBJ
```

### 3.2 Component responsibilities

| Component | Responsibility | Important boundary |
|---|---|---|
| Web app (`apps/web`) | SPA shell, panels, timeline view, keyboard shortcuts, dialogs | No business rules duplicated in React components |
| Editor core (`packages/engine`) | Project schema, commands, invariants, undo patches, selectors, snapping, time conversion, render-plan evaluation | Pure TypeScript. No DOM, React, WebGL, network, or clock access. Runs identically in tests and export. |
| Web render package (`packages/render-web`) | One preview worker owns demux, decoder sessions, the WebGL2 compositor, shaders, text rasterization, and frame/texture caches; main-realm modules handle Web Audio preview and orchestration | Decode → texture upload → composite happens in that one worker. WebGL textures never cross a worker boundary. Browser-specific and replaceable behind engine interfaces. |
| Export package (`packages/export`) | Snapshot runner, offline frame loop, independent export worker (own decoders, WebGL2 context, `VideoEncoder`, muxer), offline audio mix handoff, progress, cancellation, validation | Must call the same `evaluate` and renderer code as preview; it does not share live GPU resources with the preview worker |
| Platform package (`packages/platform`) | API client, resumable upload, IndexedDB/OPFS repositories, auth, telemetry, capability probe | Only layer that knows about HTTP or storage |
| API (`apps/api`) | Auth, workspaces, projects/revisions, asset metadata, upload sessions, export jobs, quotas | Owns authorization and validation; never renders frames |
| Ingest workers (`apps/worker-media`) | Probe, validate, transcode/remux, normalize audio, extract peaks and images | Stateless CPU processes; all durable state in DB/object store |
| Render workers (Phase 2) | Durable or fallback final exports | Not part of the v1 critical path |

### 3.3 Stack choices and why

| Concern | Choice | Reason |
|---|---|---|
| Language | TypeScript strict end to end; shared schema package | One language from UI to workers; fewer contract mismatches. Hot GPU loops live in shaders, not JS. |
| Web app | React + Vite single-page app | The editor is a long-lived client application; no server rendering requirement. Vite gives fast iteration. |
| Preview compositing | WebGL2 on `OffscreenCanvas` in a dedicated preview worker that also owns its decoders | Broad desktop availability, enough performance for layered 2D at 1080p, mature debugging. Keeping decode and compositing in one worker allows `VideoFrame` upload without transferring GPU textures. The `RenderBackend` interface leaves room for WebGPU for heavier effects. |
| Decode/encode | WebCodecs `VideoDecoder`, `VideoEncoder`, `AudioEncoder`; MP4 demux/mux libraries such as mp4box.js and mp4-muxer | Frame-level control and hardware acceleration without real-time capture constraints. |
| Audio | Web Audio API and `OfflineAudioContext`, with a shared AudioWorklet limiter | Low-latency preview scheduling and fast offline mixdown from the same gain/envelope rules. |
| Backend | Node.js + Fastify (or equivalent), OpenAPI, shared Zod schemas | Lightweight modular monolith; good fit with media tooling and TypeScript. |
| Data | PostgreSQL, Redis with BullMQ, S3-compatible storage + CDN | Relational integrity and JSON documents, reliable background jobs, cheap private blob storage with range reads. |
| Media processing | FFmpeg and FFprobe in stateless workers | Decodes almost any creator input and produces the exact normalized derivatives the browser consumes. |

### 3.4 Key decisions (ADR summary)

| # | Decision | Rejected alternative and reason |
|---|---|---|
| D1 | Local-first editing and local final export for v1 | Server-only editing adds latency to every gesture and makes preview expensive; `MediaRecorder` real-time capture is frame-imprecise and drops frames under load. |
| D2 | Cloud ingest normalizes all media into a small fixed derivative set | Making the browser handle arbitrary codecs, HDR, rotation, and VFR multiplies compatibility bugs. A predictable H.264 SDR master is cheaper to support. |
| D3 | One pure engine and one renderer implementation for preview and export | Separate FFmpeg-filter export would drift from preview in timing, fonts, filters, and transitions. Parity must be structural, not aspirational. |
| D4 | Integer frames are the canonical video time unit; audio is computed at 48 kHz from exact integer ratios. All video masters are normalized to 60 fps. | Floating-point seconds accumulate drift, and mixed source rates create fractional-offset phase bugs on split/trim. One common master rate makes mapping integral. |
| D5 | Engine lives outside React; React never owns playback state | React re-renders are for panels and commands. Per-frame updates go through external stores and direct canvas/transform updates. |
| D6 | Assets are immutable and content-hashed; project documents reference asset IDs | In-place mutation breaks undo, versions, export snapshots, and caching. |
| D7 | Cloud sync sends whole-document snapshots with optimistic revision checks; undo history is local | Operational-transform/CRDT sync is unnecessary for single-user v1. Documents are small; snapshots are simple and robust. |
| D8 | Modular monolith until scale forces otherwise | Uploads, projects, and jobs share transactions and schema. Independent services would add operational cost without user value. |
| D9 | WebGL2 ships first; WebGPU is an optimization behind the same backend contract | WebGL2 is sufficient for v1's 2D shader workload and reduces launch risk. |
| D10 | Server rendering is deferred until local capability data proves the need | A second renderer is the largest parity and maintenance risk. If needed, reuse the engine on GPU workers or extract a shared native core; never fork semantics. |

---

## 4. Client architecture: the editing workstation

### 4.1 Suggested repository shape

```text
reel-editor/
├─ apps/
│  ├─ web/                  # React SPA; feature folders: library, preview, timeline, inspector, export
│  ├─ api/                  # modular monolith: auth, workspaces, projects, assets, uploads, exports
│  └─ worker-media/         # BullMQ worker processes; FFmpeg jobs and derivative writers
├─ packages/
│  ├─ engine/               # pure document schema, commands, undo, time, snapping, render-plan
│  ├─ render-web/           # WebGL2 backend, shaders, text raster, decoders, playback, audio
│  ├─ export/               # offline export runner and muxing
│  ├─ protocol/             # shared DTOs and Zod schemas, generated API types
│  ├─ platform/             # API client, IndexedDB/OPFS repositories, upload manager, telemetry
│  └─ ui/                   # design system and accessible primitives
├─ infra/                   # container images, migrations, IaC, dashboards
└─ tests/                   # fixtures, golden projects, Playwright end-to-end suites
```

`packages/engine` and the renderer interfaces are the heart of the product. Treat changes there like changes to a compiler: versioned, tested against golden projects, never casually patched inside a React component.

### 4.2 State is split into four kinds

Mixing these is the most common way web editors become slow and buggy.

| State kind | Examples | Owner | Persisted? | Undoable? |
|---|---|---|---|---|
| **Canonical document** | tracks, clips, trims, text, keyframes, effects, gains, canvas settings | Engine document store | Yes — local and cloud | Yes |
| **Session state** | playhead frame, selection, zoom and scroll, snapping toggle, open panel, active tool | Session store | Preferences only | No |
| **Derived state** | `clipsAt(frame)`, track pixel layout, effective keyframed values, total duration, export-readiness blockers | Pure selectors and memoized computations | No | No |
| **Transient interaction** | clip being dragged, trim preview, snapping guide, hover | Drag controller overlay | No | No — becomes one command on commit |

React subscribes through `useSyncExternalStore` with narrow selectors. The playhead, waveform, thumbnails, and clip positions during a drag are updated with `requestAnimationFrame`; timecode labels update at ~10–15 Hz, not by re-rendering the tree at display refresh rate. A 60 s project has a small document (typically tens to low hundreds of kilobytes), so structural sharing plus cheap selectors is sufficient; no distributed state framework is needed on the hot path.

### 4.3 Commands, invariants, and undo

Every edit follows one path:

```text
user intent → command object → validate against document → apply pure reducer
            → produce new document + forward/inverse patches → commit
            → notify subscribers → schedule local autosave and cloud sync
```

Example commands: `clip.add`, `clip.remove`, `clip.move`, `clip.trimStart`, `clip.trimEnd`, `clip.split`, `clip.duplicate`, `clip.setProperty`, `keyframe.upsert`, `track.setGain`, `text.updateStyle`, `asset.place`, `history.undo`, `history.redo`.

Rules that keep undo trustworthy:

- Commands never mutate their input. Validation failures return typed errors and leave state untouched.
- Every committed command returns its inverse. Undo/redo replays inverse/forward patches; no "undo by reloading a snapshot from the server."
- A slider drag or clip drag commits **one** undo step. Continuous edits to the same property are coalesced within a short window (~400 ms) keyed by command name and target.
- History is bounded (for example 200 entries or 50 MB, whichever is reached first). Session state such as selection is restored best-effort on undo, but is not itself an undoable change.
- Removing a clip or track never deletes library media, so undo can always restore it while the asset exists. Explicitly deleting a library asset is a separate, confirmed soft delete with a grace period and a restore call; an in-progress export holds server-visible pins so its sources cannot be reclaimed underneath it.
- Schema changes go through explicit, ordered migrations on load. Old documents never silently mutate in place.

### 4.4 Interaction blueprint

Professional feel comes from predictable input, not only fast rendering.

| Input | Behavior |
|---|---|
| Space | Play/pause |
| J / K / L | Shuttle backward / pause / forward; repeated presses increase speed in capped steps for preview |
| Left / Right arrow | Step one frame; with Shift, one second |
| S or Ctrl/Cmd+B | Split selected clip(s) at playhead |
| Delete / Backspace | Delete selection |
| Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z | Undo / redo |
| Drag clip body; drag either edge | Move with snapping; trim non-destructively. Edge hit zones are generous and change cursor. |
| Ctrl/Cmd + mouse wheel; wheel | Zoom timeline around pointer; horizontal scroll or vertical track scroll |
| `,` / `.` or dedicated buttons | Nudge selected clip by one frame |

- Snapping targets: playhead, clip edges on all tracks, project start/end, and optionally a fixed grid. The snapped target is highlighted before release; holding a modifier temporarily disables snapping.
- Trims are reversible and clamped to available source media. Trimming never rewrites source files.
- All destructive-looking actions are undoable; delete is not a confirmation-dialog minefield. Destructive actions that cannot be undone (permanent version deletion) ask for confirmation.
- A visible shortcut cheatsheet and command palette make the tool learnable without cluttering the canvas.

---

## 5. Timeline data model and time semantics

### 5.1 Representative project document

The stored document is plain JSON, validated by one shared schema. IDs are stable UUIDv7/ULID-style identifiers. The example is abridged but structurally real.

```json
{
  "schemaVersion": 1,
  "id": "prj_01J9Z3K5Q8",
  "title": "Launch day reel",
  "canvas": { "width": 1080, "height": 1920, "fps": 30, "background": "#000000" },
  "durationFrames": 1800,
  "tracks": [
    {
      "id": "trk_v_main",
      "type": "video",
      "name": "Main",
      "locked": false,
      "hidden": false,
      "muted": false,
      "clips": [
        {
          "id": "clp_intro",
          "kind": "video",
          "assetId": "ast_01J9Z4A2",
          "start": 0,
          "duration": 450,
          "sourceInFrame": 90,
          "fit": "cover",
          "transform": { "x": 0.5, "y": 0.5, "scaleX": 1.0, "scaleY": 1.0, "rotationDeg": 0, "opacity": 1.0 },
          "audio": { "gainDb": 0, "fadeInFrames": 6, "fadeOutFrames": 12 },
          "keyframes": [
            { "property": "transform.scaleX", "at": 0, "value": 1.0, "interp": "easeOut" },
            { "property": "transform.scaleX", "at": 30, "value": 1.08, "interp": "hold" },
            { "property": "transform.scaleY", "at": 0, "value": 1.0, "interp": "easeOut" },
            { "property": "transform.scaleY", "at": 30, "value": 1.08, "interp": "hold" }
          ],
          "effects": [{ "type": "brightness", "value": 0.05 }]
        }
      ]
    },
    {
      "id": "trk_v_overlay",
      "type": "video",
      "name": "Overlay",
      "locked": false,
      "hidden": false,
      "muted": false,
      "clips": [
        {
          "id": "clp_title",
          "kind": "text",
          "start": 15,
          "duration": 75,
          "text": "Launch day",
          "style": { "fontId": "font_sora_bold_v1", "sizePx": 120, "fill": "#FFFFFF", "stroke": null, "align": "center" },
          "transform": { "x": 0.5, "y": 0.22, "scaleX": 1.0, "scaleY": 1.0, "rotationDeg": 0, "opacity": 1.0 }
        }
      ]
    },
    {
      "id": "trk_a_music",
      "type": "audio",
      "name": "Music",
      "gainDb": -6,
      "muted": false,
      "clips": [
        {
          "id": "clp_music",
          "kind": "audio",
          "assetId": "ast_01J9Z7M1",
          "start": 0,
          "duration": 1800,
          "sourceInSample": 0,
          "gainDb": 0,
          "fadeInFrames": 0,
          "fadeOutFrames": 45
        }
      ]
    }
  ]
}
```

The asset catalog is separate from the document. Typical asset fields: `id`, `workspaceId`, `displayName`, `kind`, `status`, `error`, `sha256`, `bytes`, probe metadata (duration, rotation, fps, resolution, codecs, color info), derivative keys, and timestamps. Only asset IDs appear in project documents.

### 5.2 Invariants

1. **Half-open intervals.** A clip covers `[start, start + duration)`. Adjacent clips do not overlap. Splitting at frame `T` yields `[start, T)` and `[T, oldEnd)`, never a duplicated frame.
2. **Integer timing only, with explicit units.** `start`, `duration`, fade lengths, and keyframe offsets are project frames; keyframe `at` is a clip-local project frame. A video clip's `sourceInFrame` is an integer frame index in its normalized 60 fps edit master. An audio clip's `sourceInSample` is an integer sample index at 48 kHz in its audio master. Floats are allowed for continuous visual/audio values, never for persisted time.
3. **Bounds.** Project duration is between 1 frame and `fps × 60`. Clips lie within the project, have positive duration, and the mapped source span stays inside the asset's media. Text and generated clips have no asset reference.
4. **Track typing.** Audio tracks contain audio clips. Visual tracks contain video, image, text, sticker/shape clips. Track array order is z-order, later tracks paint above earlier ones. Clips within one track never overlap.
5. **Asset references are immutable.** A project never embeds media bytes. Missing or not-yet-ready assets are explicit states; preview shows a placeholder, and export lists them as blockers.
6. **Deterministic evaluation.** The render plan depends only on the document snapshot and frame index. Randomness is seeded from clip/node IDs. Nothing reads `Date.now()` or unseeded `Math.random()`.
7. **Stable identity.** IDs are never reused. Deleting and undoing restores the same IDs so caches and references remain valid.
8. **Server re-validation.** The API validates schema, size, numeric bounds, and asset ownership on every save. Client validation improves UX; it is not a security boundary.

### 5.3 Time math

The project's integer frame rate is the clock of the timeline. For project frame `f` and clip `c`:

```text
projectFps p ∈ {30, 60}; normalized video master rate m = 60 fps
factor = m / p                                  // 2 for a 30 fps project, 1 for 60 fps

// VIDEO - every project frame selects exactly one master frame
localFrame    = f - c.start                     // 0 <= localFrame < c.duration
sourceFrame   = c.sourceInFrame + localFrame × factor

// AUDIO - every project frame owns an exact integer span of 48 kHz samples
samplesPerFrame = 48000 / p                     // 1600 at 30 fps, 800 at 60 fps
clipStartSample = c.start × samplesPerFrame
sourceSample(j) = c.sourceInSample + j          // j = local sample offset, speed = 1
```

All of these are integer operations; no fractional source offset exists to lose on a split. Conforming every video master to 60 fps is what buys that simplicity: a 30 fps project selects every second master frame, and a 60 fps project maps one-to-one. Sources delivered at another rate (24, 25, 29.97, 30, etc.) are conformed at ingest, duplicating or dropping frames as required. Speed is fixed at 1.0 in v1; adding retiming means defining rational source stepping in this module, not changing the document model. Timecode display is a formatting concern only.

**Edit consequences are exact:** trimming `n` project frames from a video clip's head sets `sourceInFrame += n × factor`; splitting at local frame `D` gives the right clip `sourceInFrame += D × factor`. For audio, both operations advance `sourceInSample` by the corresponding whole number of 48 kHz samples (`n × samplesPerFrame` or `D × samplesPerFrame`). Fades are stored in project frames for the UI and converted to whole sample counts at render time. The source master and audio master are never modified.

---

## 6. Preview pipeline: making editing feel immediate

### 6.1 The frame path

For timeline frame `F`, the engine produces an immutable `RenderPlan`; the renderer only executes it.

```ts
// packages/engine - pure, synchronous, no IO
export function evaluate(doc: ProjectDoc, frame: number): RenderPlan;

// Illustrative output shape
{
  frame: 137,
  canvas: { width: 1080, height: 1920 },
  layers: [
    {
      clipId: "clp_intro",
      kind: "video",
      source: { assetId: "ast_01J9Z4A2", frame: 227, quality: "proxy" },
      fit: "cover",
      transform: { /* interpolated at local frame 137 */ },
      opacity: 1,
      passes: [{ type: "brightness", value: 0.05 }]
    }
  ],
  audio: [/* active audio contributions and gain envelopes */]
}
```

The flow per presented frame:

1. **Resolve** the frame: playhead or scrub target → target project frame `F`.
2. **Evaluate** the document snapshot at `F`. This is microsecond-scale pure computation; it also resolves keyframes, active clips, transforms, and shader parameters.
3. **Acquire sources inside the preview worker.** Each active video layer requests the proxy frame mapped from `F` (same 60 fps timing as the master). Hits come from that worker's GPU texture cache; misses are scheduled in the clip's decode session. Demux, `VideoDecoder` callbacks, texture upload, and WebGL live in the same worker and share one GPU context.
4. **Upload and composite in that worker:** `texImage2D` from the decoded `VideoFrame` → close the frame → draw layers bottom-to-top into ping-pong render targets with shaders → apply filters and opacity → output the frame to the preview `OffscreenCanvas`.
5. **Present**. For playback, the scheduler aims for the frame matching the authoritative clock at vsync. For a scrub or pause, present the exact requested frame when ready and ignore stale results.

Preview rendering resolution is decoupled from project resolution. The v1 preview render target is typically 540 × 960 for a vertical project (optionally up to 1080 × 1920 on fast GPUs). Vector layers such as text and shapes are rasterized at the target scale so they stay crisp. Geometry is expressed in normalized or project coordinates, so preview and export lay out identically.

### 6.2 Decode sessions and seeking

Preview never uses raw source files directly. It uses the ingest-generated proxy, which is deliberately boring: MP4, H.264, short GOP (~0.5 s), no B-frames, faststart. A per-asset sample index maps presentation timestamps to byte ranges and sync samples.

**To seek to master frame index `s`:**

1. Increment the decoder session's seek epoch. Outputs from older epochs are ignored and released immediately; rapid scrubs never queue up unbounded work.
2. Find the target sample for frame `s` and the nearest preceding sync sample in the index.
3. Reset/flush the `VideoDecoder`, then decode from that keyframe and discard earlier output until the target sample appears. With a half-second GOP this is a small, bounded number of frames. Warm decoders seek faster than cold ones.
4. In the same worker, upload the chosen `VideoFrame` into a WebGL texture, then close the frame. Texture bytes stay in that context's cache; `VideoFrame` objects are not retained and no GPU texture is transferred anywhere.

Additional rules:

- While scrubbing rapidly, only the latest requested frame runs. Intermediate targets are dropped. The previous clean frame may remain visible for a few milliseconds rather than flashing black.
- If measured scrub latency misses budget on low-end GPUs, enable an optional all-intra low-resolution scrub proxy or lower proxy resolution. Make it data-driven, not a rewrite.
- At most the visible active clips decode. Hidden tracks, muted preview panels, and off-screen library thumbnails do not consume decoder sessions. Library thumbnails are static images.
- Hardware decoder sessions are a scarce resource. The proxy path may explicitly prefer software decoding for 540p H.264 to reserve hardware capacity for full-resolution export; the capability probe benchmarks both on actual hardware.
- Codec work runs asynchronously on the browser's media threads, but output callbacks, upload, and compositing are serialized in the preview worker. A bounded look-ahead queue is driven by decoded timestamps; backpressure stops feeding chunks when full. Every error path closes frames in `finally`.

### 6.3 Playback clock and scheduling

Two clocks must agree: when a frame is shown and when sound is heard. v1 uses one authority.

- **Audio-active playback:** `AudioContext` output time is authoritative. The context is resumed by a user gesture. Playback maps timeline frame 0 to a scheduled context timestamp; each rendered video frame is due when the clock crosses its midpoint/interval per the presentation rule. Output latency from `getOutputTimestamp()` is accounted for when mapping context time to what the user currently hears.
- **Silent playback:** a monotonic high-resolution timer (`performance.now()` plus audio-hardware timing when available) drives the same scheduler interface.
- **Starting:** decode/prime the first frame and enough audio to avoid startup underrun, then start the clock and audio together. Do not start audio on the first video callback.
- **Running:** at each display refresh choose the frame due for the current clock. If video decoding or compositing falls behind, drop late video frames to catch up. Audio is never stretched, restarted, or speed-adjusted to match janky video. If ahead, wait and repeat the held frame.
- **Seeking/pausing:** stop and disconnect scheduled audio sources, clear queued video work, bump epochs, place the playhead on an exact frame, preroll it, and resume only when ready. Pausing never leaves stray scheduled sound.
- **Drift:** compare presented frame cadence with the authoritative clock. Small drift is absorbed by normal frame selection; large drift triggers catch-up/resync rather than gradual audio distortion.

A 30 fps timeline is normally presented at 30 distinct frames per second on a 60 Hz display; the scheduler is refresh-rate independent. Export does not use this real-time scheduler at all, which is why a slow GPU produces a slower export rather than a broken, dropped-frame video.

### 6.4 Audio preview

- Preview audio comes from the normalized 48 kHz stereo preview derivative. The graph is built per active clip: decoded buffer → clip gain/fade automation → track gain → master bus → safety limiter → output. Gains in dB convert to amplitude as `10^(dB / 20)`.
- Fades use sample-accurate ramps, not frame-rate volume stepping. Every fade has a minimum de-click ramp.
- `AudioBufferSourceNode`s are scheduled relative to the audio clock with exact offsets for clip trims. Buffer sources are single-use and discarded on stop; cached decoded buffers are bounded LRU entries, not leaked per seek.
- The limiter is a deterministic AudioWorklet DSP module shared with offline export. It prevents clipping from summed layers and applies a true-peak ceiling. Automatic loudness normalization is a separate optional Phase 2 feature; when added it should target a sensible social-delivery loudness (for example around −14 LUFS with −1 dBTP ceiling) and be shown to the user.
- Music is never modified or pitch-shifted just because video frames were dropped.

### 6.5 Compositing, text, and color

- **Backend contract:** `createTextureFromVideoFrame`, `createRenderTarget`, `drawLayer`, `applyPass`, `present`. Shaders implement transforms, opacity, blend modes, color adjustments, masks, and fades. Common paths are batched; ping-pong targets avoid feedback reads. No GPU readback on the preview path.
- **Text:** rasterize with Canvas 2D in an `OffscreenCanvas` inside the worker so the browser's shaping engine handles Arabic, Devanagari, combining marks, and emoji. Bundle licensed WOFF2 fonts with the app and load them before rendering; record a font content hash/style ID in the document. Cache text textures by content, style, font hash, resolution level, and layout width. Animated text properties transform the cached texture; changing text content re-rasterizes it. Export rasterizes at export resolution.
- **Color:** normalized video is SDR BT.709, 8-bit. Uploaded frames are decoded with their tagged matrix/range into a linear working space; layers composite premultiplied in RGBA16F render targets (with a documented RGBA8 fallback if half-float rendering is unavailable). The final pass converts to display sRGB for the preview canvas or BT.709 transfer for export and applies dithering to reduce banding. The encoder writes correct color/range tags. Preview hardware color management may introduce small display differences. The rendered frames are deterministic for a given engine, settings, and browser build; a hardware encoder's compressed bytes may vary slightly, so conformance compares decoded frames and timing within tolerance.
- **Generated shapes/stickers:** text, rectangles, solid/gradient fills, and bundled SVG stickers rasterize locally; no missing network resource may block a frame.

### 6.6 Caches and memory budgets

| Cache | Contents | Budget and eviction |
|---|---|---|
| GPU frame textures | Decoded proxy frames at preview resolution | ~128 MB LRU; pin frames in the next ~0.5 s; evict farthest from playhead first |
| Decoder in-flight frames | Decoded `VideoFrame`s awaiting upload | ≤ 8 per active decoder; always closed after upload/drop |
| Text/shape textures | Rasterized overlay layers | ~32 MB LRU keyed by content/style/resolution |
| Audio buffers | Decoded preview PCM for active regions | ~96 MB LRU; release tracks deleted or far from view |
| Timeline images | Posters and filmstrip sprites | Browser/CDN image cache, small compressed images only, no video decoders |

If memory pressure rises, reduce preview target resolution and cache sizes before dropping correctness. Long editing sessions run a soak test that checks heap and GPU memory return to baseline after projects are closed.

---

## 7. Export pipeline: deterministic output, faster than real time

### 7.1 Capability gate

At startup (and before each export when cheap), the client runs a cached self-test per browser/GPU/driver fingerprint:

- `VideoEncoder.isConfigSupported` and a real tiny encode for H.264 1080 × 1920 at 30 and 60 fps with target bitrate/profile/level; prefer hardware acceleration, allow a tested software path.
- `AudioEncoder.isConfigSupported` and a real encode for AAC-LC 48 kHz stereo. If Chromium's AAC encoder is unavailable or misses quality/performance gates, benchmark a vetted WASM AAC encoder as a local fallback; otherwise gate the device like any other unsupported encoder.
- OffscreenCanvas WebGL2 with required extensions, OPFS/File System Access availability, sufficient storage estimate, and the bundled MP4 muxer round-trip.
- WebCodecs H.264 decode of the normalized edit master.

`isConfigSupported` is necessary but not sufficient: some combinations report support then fail on configure or first output. The self-test plus telemetry by GPU/driver makes support decisions evidence-based. Unsupported devices see a clear explanation and, once available, a "Render on server" option.

### 7.2 Export is a function of a frozen snapshot

When export starts, the engine freezes the committed document and its revision number. Edits continue in a separate document copy while export runs. The exported file corresponds exactly to that revision.

**Asset lease before rendering.** A local snapshot exists only in the browser, so the server cannot infer its references from project rows. Before work begins, the client calls the API to acquire a server-visible, time-limited pin for every asset the snapshot uses (`purpose: local_export`, TTL around 10 minutes). While exporting it renews the lease with a heartbeat well inside the TTL, downloads or reads the required masters into OPFS, and releases the pins on completion, cancellation, or terminal error. If the tab crashes, the pins simply expire. Server garbage collection treats nonexpired pins as hard references. The local renderer also holds its decoded/cached sources, but the lease is what prevents a concurrent server-side cleanup from deleting a master that an export still needs.

```text
1. Prepare     Resolve assets and fonts; confirm every referenced asset is ready.
               Ensure required render masters and audio masters are downloaded/cached.
2. Mix audio   OfflineAudioContext at 48 kHz renders the full 60 s master mix using
               the same graph rules and limiter DSP as preview; produce float PCM.
3. Render      For each project frame F = 0 .. durationFrames-1 (offline, unpaced):
                 plan = evaluate(snapshot, F)
                 prefetch/decode needed master frames (sequential look-ahead per active clip)
                 composite at full export resolution -> VideoFrame/RGBA output
                 VideoEncoder.encode(frame) with configured keyframe cadence
                 wait when encoder/queue/muxer backpressure exceeds the bound
4. Encode A/V  AudioEncoder consumes PCM in chunks; video and audio chunks feed the MP4
               muxer with timestamps derived from integer frame/sample indices.
5. Finalize    Flush encoders and muxer; write MP4 with faststart; atomically promote
               from temp file to final output; offer download/save.
```

Properties of this loop:

- **Correct threading and resource ownership.** The export worker owns its own decoder sessions, WebGL2 context, textures, `VideoEncoder`, and muxer, exactly as the preview worker owns its resources. Full-resolution `VideoFrame`s are uploaded to export-context textures and closed inside that worker; GPU textures never cross threads. Web Audio's `OfflineAudioContext` is hosted in the window/audio realm because it is not exposed in dedicated workers. It renders the mix asynchronously and transfers 48 kHz PCM to the export worker. The UI stays responsive, and the DSP rules and limiter worklet match preview.
- **No dropped frames, ever.** If compositing or encoding is slow, export takes longer. Every output frame index `0…N−1` is submitted in order. Missing/undecodable frames are errors, not silent gaps.
- **No real-time dependency.** A 60 fps project on a device only capable of 20 fps composition still exports all 3,600 frames correctly, just more slowly.
- **Bounded memory.** At most 3–4 frames are in flight across decode/composite/encode. Full-resolution RGBA frames are large (1080p ≈ 8 MB, 4K ≈ 33 MB); queues are counted in frames and bytes, not unbounded promises. Encoder queue size is polled or driven by acknowledgements.
- **Zero-copy where it pays.** Compositor output feeds `VideoEncoder` as a `VideoFrame` created from the canvas/GPU resource when supported; avoid main-thread copies of every RGBA frame.
- **Isolation.** Heavy frame work lives in dedicated workers. Preview playback can continue during export at reduced quality if the user wants to review another section, with export given priority.
- **Pinned behavior.** Shaders, font files, engine version, and codec settings are app-versioned. Telemetry records app version, browser, GPU/driver bucket, encoder config, and duration.

### 7.3 Encoding and muxing settings

Start with H.264 High profile, 8-bit 4:2:0, BT.709, a keyframe interval around 1–2 s, and a target bitrate; AAC-LC 48 kHz stereo at 192 kbps (256 kbps optional). Use the WebCodecs `avc` output format that the muxer expects (for example Annex B or AVC format with `avcC` description) and explicit duration on the final frame/chunk. WebCodecs takes integer microsecond timestamps, so compute them from frame indices with rounding; have the muxer write the video track at a timescale derived from the exact project frame rate so rounding never accumulates into drift. Keep audio priming/edit-list handling correct so A/V duration matches within one audio frame.

**Bitrate caveat:** WebCodecs exposes a target bitrate but not a portable hard peak-rate/VBV-buffer control across hardware encoders. Do not label a number as a guaranteed maximum or advertise a platform upload ceiling based on it. Treat the configured value as a target, measure actual peak bitrate and file sizes on the motion/complexity test corpus for each encoder bucket, and pick defaults with headroom for the target platforms. If strict capped VBR becomes a product requirement, that needs an encoder wrapper or software/native path that actually exposes rate control; switching muxers alone cannot provide it.

Presets are named, versioned records (`reel-1080p30-v1`, `reel-1080p60-v1`, `draft-720p-v1`) so changing a bitrate never silently changes old exports. Do not promise a specific encoder quality sight-unseen: tune CRF/bitrate, keyframe interval, and hardware versus software defaults against a test corpus of motion-heavy, text-heavy, and dark-gradient footage.

### 7.4 Progress, cancellation, and recovery

- Progress is based on completed video frames plus encode/finalize stages, not a fake timer. ETA is an exponential moving average of recent per-frame throughput, displayed only after a short warm-up. Stages are visible: Preparing media → Mixing audio → Rendering & encoding → Finalizing.
- Cancel stops feeding encoders, closes all frames/decoders, aborts writes, deletes the temporary output, and releases the export's asset pins. The project is untouched. Terminal failures follow the same cleanup; a crashed tab relies on lease expiry.
- The UI warns that closing the tab cancels a local export. v1 does not attempt background survival or resume; it writes to OPFS temp first and only offers a file after finalization and integrity checks (MP4 structure parse, non-zero frame count, expected duration, decodable first/last samples).
- Output is saved via the File System Access API save picker when available, otherwise a normal download. A completed export is not kept in cloud storage unless the user opts in or the server rendered it.
- The frame loop and encoding run off the UI thread in workers, and export shows a persistent in-app indicator. The tab still owns the process: browser throttling, memory pressure, or closing it cancels a local export. Users are advised to keep the tab open; this limitation disappears with Phase 2 server rendering.

### 7.5 Preview/export parity is tested, not assumed

Both modes call the same `evaluate` and shader/text code. Differences are restricted to source quality (proxy versus master), render target resolution, optionally reduced preview effects, and clock. The export conformance suite renders a golden project at every frame and compares engine output against approved hashes/perceptual diffs and exported MP4 frames decoded independently by FFmpeg. Tolerance covers GPU rasterization variance; layout, timing, text content, colors within a small delta, and audio timing are hard gates. Any intentional preview-only shortcut is explicit in the plan and tested.

### 7.6 Cloud rendering (Phase 2)

Local export is the fastest path and avoids upload on the critical path, but some devices and browsers will not support it, and some users want an export that survives closing the tab. Add a durable server export job with states `queued → preparing → rendering → encoding → uploading → ready | failed | canceled`, idempotency keys, progress events, retries, and expiring download links.

**Implementation rule:** do not write a second renderer in FFmpeg filter syntax. First spike the lowest-risk path that preserves semantics:

- **Preferred exploration:** run the same browser engine in a pinned headless Chromium build on GPU workers, feeding rendered frames to hardware encoders. This maximizes parity but must pass throughput, driver stability, and cost gates.
- **If that fails the gates:** extract the hot compositor/audio renderer into a native core (for example Rust + wgpu) compiled both to the browser and native workers, with native FFmpeg for decode/encode. This is a major investment justified only by measured demand.

Until one path is proven, server rendering stays behind a capability flag rather than shipping a divergent renderer.

---

## 8. Media ingest: turning phone footage into predictable inputs

The browser is deliberately shielded from codec and container diversity. Ingest is where that complexity is paid once per upload, in the background, so every later preview and export sees the same clean formats.

### 8.1 Upload flow

```mermaid
sequenceDiagram
  actor C as Creator
  participant W as Web app
  participant A as API
  participant O as Object storage
  participant Q as Redis queue
  participant I as Ingest worker
  participant D as PostgreSQL

  C->>W: Select file(s)
  W->>A: POST /v1/assets/upload-sessions
  A->>D: Create asset + upload session (uploading)
  A-->>W: assetId, uploadId, presigned part URLs
  loop Resumable parallel multipart upload
    W->>O: PUT part directly to private bucket
    O-->>W: ETag
  end
  W->>A: POST /v1/assets/{id}/complete-upload (parts + ETags)
  A->>O: Verify object/size, complete multipart
  A->>Q: Enqueue ingest(assetId) with idempotency key
  A-->>W: asset queued
  Q->>I: Deliver job
  I->>O: Read original, stream to FFprobe/FFmpeg
  I->>O: Write derivatives
  I->>D: Update asset status + metadata
  W->>A: Poll asset status (or subscribe to SSE)
  A-->>W: preview_ready, then ready
```

1. The client requests an upload session. The API authenticates the user, checks workspace quota and declared file limits, creates an asset row and a resumable multipart session.
2. Parts (typically 8–16 MiB) are uploaded **directly to object storage** with presigned URLs, a few in parallel. The browser retries failed parts and remembers the upload ID/part ETags so a refresh can resume. The API never proxies media bytes.
3. On completion the API verifies the object and enqueues ingest idempotently. The client may optimistically show a local file tile, but timeline use requires at least `preview_ready`.
4. A worker probes the actual bytes, validates them, and produces preview derivatives first (Phase A). The asset becomes `preview_ready` and can be edited and previewed. It then produces normalized edit masters (Phase B) and becomes `ready` for export.
5. Errors are terminal states with a user-readable reason and machine code (`unsupported_color`, `corrupt_media`, `no_video_stream`, `quota_exceeded`, `transient_ingest_error`). Transient failures retry with backoff and finally surface a Retry action.

### 8.2 Derivative set

| Derivative | Specification | Consumer and purpose |
|---|---|---|
| **Original** | Untouched uploaded bytes, private | Audit, future reprocessing; never parsed by the browser |
| **Edit master** `render.mp4` | H.264 High, 8-bit yuv420p, SDR BT.709, square pixels, rotation baked in, CFR at exactly 60 fps, longest edge capped at 3840, audio stripped, faststart, high-quality encode (starting CRF ≈ 16–18) | Local full-resolution export. A source already conformant at 60 fps may be remuxed or minimally processed to avoid generation loss; other rates are transcoded. |
| **Preview proxy** `preview.mp4` | Derived directly from the original using the same `ConformPlan` as the master for orientation, frame sampling, and timing — not cut from the master file — with its own preview resolution: H.264 Main/Constrained Baseline, max longest edge 960 (540 × 960 vertical), CFR 60 fps, keyframe every ~0.5 s, no B-frames, audio stripped, faststart, ~2–4 Mbps | Interactive preview, scrubbing, caching. Can become ready while the heavier master is still encoding. |
| **Audio master** `audio-master.flac` | 48 kHz stereo, 24-bit lossless PCM in FLAC; decoded from source, downmixed/resampled once; scale unchanged | Final audio mix; avoids relying on arbitrary original audio codecs on the client |
| **Preview audio** `audio-preview.m4a` | AAC-LC 48 kHz stereo, ~160 kbps | Low-latency preview scheduling and memory-light decoding |
| **Peaks** `peaks.bin` | Min/max/RMS pyramid, base around 100 bins/s plus coarser levels; compact typed-array format | Waveform drawing at every zoom without rescanning audio |
| **Poster + filmstrip** | Optimized WebP poster and sprite tiles at roughly one frame per second | Library cards and timeline clip thumbnails; static images only |
| **Still-image master** | Orientation-corrected, color-profile-handled JPEG/PNG/WebP, longest edge ≤ 3840 | Image clips in preview/export; usual bitmap decode instead of video decoding |

Derivation rules live in a versioned media manifest (`ingest-v1`). Keys include that version; rebuilding derivatives later is a background migration, never an in-place overwrite that breaks an export snapshot. The edit master is an editing source, not an archival promise: the original remains the highest-quality reference.

### 8.3 Normalization decisions

- **Rotation and pixel aspect ratio:** apply metadata at ingest so every later stage sees upright square pixels. This removes the classic bug where preview uses rotation metadata but an encoder does not.
- **Frame rate and shared conform decisions:** probe the source, then build one `ConformPlan` per asset describing rotation, pixel-aspect handling, frame-rate conversion to 60 fps CFR, timestamp offset, and audio sync. Output resolution is a per-derivative parameter applied after those shared decisions: the master is capped at longest edge 3840 and the proxy at 960, both preserving aspect ratio. Identical frame sampling, orientation, and audio alignment across the two resolutions is what matters. VFR phone captures are common; they are conformed deterministically so later frame mapping is integral. A 30 fps project displays every second master frame; a 60 fps project displays every frame.
- **Deriving preview before master:** the proxy and preview audio are Phase A outputs generated **from the original** according to the shared `ConformPlan` timing/geometry decisions used for the Phase B master, rendered at the proxy's own target resolution. They are not cut from a master that does not exist yet. Both paths can run in parallel on separate workers or sequentially; once Phase A passes its validation the asset is `preview_ready`. Phase B then produces the edit master and audio master and marks the asset `ready`. Golden fixtures assert proxy/master frame and audio alignment at the start, middle, and end of clips, with scaling deliberately excluded from the alignment comparison.
- **No audio normalization by default:** preserve the creator's level and dynamics. Track/clip gain and the master limiter are applied at mix time. Phase 2 may offer optional loudness normalization as an explicit preset.
- **Color:** v1 accepts 8-bit SDR. Detect HDR/10-bit and reject at validation rather than silently producing washed-out footage. Phase 2 can tone-map to SDR and record the transform version.
- **Audio/video sync:** preview and master paths share the same probed timeline and audio offsets. Containers with edit lists, delayed audio starts, or rotation metadata are handled server-side; browser code never interprets container quirks.
- **Limits:** per-file bytes, duration, and pixel count are enforced before and during decode; projects also cap the assets they may reference. Limits protect workers from decompression bombs and keep CPU cost predictable.

### 8.4 Worker design and failure behavior

- A media worker is a stateless container with FFmpeg/FFprobe, a bounded CPU allocation, a local NVMe scratch directory, and no direct internet ingress. The queue supplies `assetId`; the worker loads authoritative metadata, streams the original from object storage, writes derivatives through managed upload/storage APIs, and updates the DB in a transaction at each stable state.
- Jobs are idempotent: rerunning an ingest for the same asset and pipeline version overwrites only that asset/version's immutable derivative keys and converges to the same metadata. A worker crash returns the job to the queue after its visibility timeout.
- FFmpeg progress (`-progress pipe:1`) is mapped to coarse phases for the UI: probing, preview, master, audio/waveform. Progress is advisory; only the DB state transitions are authoritative.
- Prefer software x264 for masters where quality consistency matters; benchmark hardware encoders (NVENC/QSV/VAAPI) for proxy generation or higher throughput only after visual-quality gates pass. Ingest CPU is isolated from the API pool, so a burst of uploads never slows project saves.
- Use a work queue per environment with priority for small preview derivatives and fair scheduling across workspaces. Add autoscaling on queue age/depth. GPU instances are not required for v1 ingest.
- FFmpeg is invoked with an argument array, never shell interpolation; filenames are never passed through untrusted formats. Workers run unprivileged with read-only root filesystem, no ambient credentials beyond scoped storage access, timeouts, memory/CPU limits, and output-size checks.

### 8.5 Object layout and lifecycle

```text
bucket/
  ws/{workspaceId}/assets/{assetId}/original
  ws/{workspaceId}/assets/{assetId}/ingest-v1/render.mp4
  ws/{workspaceId}/assets/{assetId}/ingest-v1/preview.mp4
  ws/{workspaceId}/assets/{assetId}/ingest-v1/audio-master.flac
  ws/{workspaceId}/assets/{assetId}/ingest-v1/audio-preview.m4a
  ws/{workspaceId}/assets/{assetId}/ingest-v1/peaks.bin
  ws/{workspaceId}/assets/{assetId}/ingest-v1/poster.webp
  ws/{workspaceId}/assets/{assetId}/ingest-v1/filmstrip/{index}.webp
  ws/{workspaceId}/exports/{exportId}/output.mp4      # only for server-rendered exports
```

User-controlled names never appear in keys. The bucket is private; delivery goes through short-lived signed URLs or signed CDN cookies scoped at least to the workspace. Range requests are required (seeking and progressive media). Originals, masters, and previews have separate storage-class rules but share the retention rules below.

**Retention and garbage collection are driven by library membership, not by clip references.**

1. An asset row that is active (not explicitly deleted) retains all of its blobs even if no timeline currently uses it. An unused or removed clip does not cause the library item to disappear. Removing a clip is undoable locally and only changes the project document; nothing is collected on the server.
2. Deleting an asset from the library is an explicit, confirmed soft delete (`assets.deleted_at`). The API reports which projects and versions use it. Blobs remain during a grace period (for example 30 days) and while any active project, retained version, server export, or nonexpired `asset_pin` references the asset. Undoing that library deletion within the grace period calls a restore endpoint; after actual collection it cannot be undone.
3. Blob deletion is a separate asynchronous GC step. A candidate must be soft-deleted, past grace, and have zero references in `asset_references`, zero nonexpired `asset_pins`, and zero active export jobs. GC re-checks and tombstones the asset row in one transaction before enqueueing object deletion, so a concurrent undo/restore or new export lease either wins cleanly or sees the asset as gone.
4. Deleting a project only removes its document and reference rows; library assets remain. The client's local undo history is never the only thing protecting a blob. Undo-held library references survive because active library assets are retained unconditionally; the only server-visible extra hold needed for local undo of an explicit library delete is the soft-delete grace window.
5. Server-rendered exports are deleted on a short schedule (for example 7 days) unless the workspace plan says otherwise. Workspace/account deletion is an explicit purge flow that cancels jobs, expires pins, and removes blobs after its own stated grace period.

The browser's OPFS/IndexedDB media caches are disposable accelerators and may be evicted at any time; they are never the only copy of a library asset. Database and object-store versioning/PITR protect against operator error, not as a substitute for user-owned originals.

---

## 9. Backend and API design

### 9.1 Start with a modular monolith

One deployable API owns authentication, workspaces, projects, assets, upload sessions, versions, exports, and quotas. Internally it is separated into modules with explicit interfaces and shared transaction boundaries. Stateless API instances scale horizontally behind a load balancer. CPU-heavy and untrusted media work runs in separate worker pools consuming the same queue and database.

Do not split projects, assets, and jobs into network services yet. Their transactions ("create upload session", "create export snapshot", "delete workspace") are simple in one database and become distributed-systems problems when split. Revisit only for measured scaling or team ownership reasons.

### 9.2 Data model

| Table | Key fields | Notes |
|---|---|---|
| `users` | `id`, identity/provider subject, email, created_at | Prefer a managed auth provider; app maps subject to internal user |
| `workspaces` | `id`, name, plan, quota limits, owner_id | Personal workspace auto-created; sharing roles later |
| `workspace_members` | `workspace_id`, `user_id`, role | `owner`/`editor`/`viewer`; v1 mostly owner |
| `projects` | `id`, `workspace_id`, `title`, `revision` bigint, `doc` jsonb, `doc_bytes`, `created_by`, timestamps, `deleted_at` | `revision` is the optimistic concurrency token |
| `project_versions` | `id`, `project_id`, `revision`, `doc` jsonb, `label`, `reason`, `created_by`, `created_at` | Immutable named/automatic snapshots; restore creates a new revision |
| `assets` | `id`, `workspace_id`, `kind`, `display_name`, `status`, `error_code`, `error_message`, `sha256`, `bytes`, `probe` jsonb, `derivatives` jsonb, `pipeline_version`, timestamps, `deleted_at` | Active library membership retains blobs; `deleted_at` starts soft-delete grace. Derivative keys/URLs are resolved at read time; no long-lived signed URLs stored |
| `upload_sessions` | `id`, `asset_id`, `object_key`, `upload_id`, `part_size`, `state`, `expires_at` | Tracks multipart completion and cleanup |
| `asset_references` | `owner_type` (`project` or `version`), `owner_id`, `asset_id`, `workspace_id` | Maintained transactionally when documents/versions are saved; drives reference counts, deletion guards, and GC |
| `asset_pins` | `id`, `asset_id`, `workspace_id`, `purpose` (`local_export`), `expires_at`, `created_at` | Short-lived GC holds acquired before a local export, renewed by heartbeat, released on finish/cancel; expiry handles crashes |
| `exports` | `id`, `project_id`, `revision`, `preset_id`, `state`, `progress`, `error`, `output_key`, `expires_at`, timestamps | Rows only for server/durable exports; local exports create pins and send telemetry, not export rows |
| `outbox_events` | `id`, aggregate, payload, published_at | Optional transactional outbox for reliable enqueue/notifications |

Use migrations checked into source control. Indexes: projects by `(workspace_id, updated_at desc)` where not deleted; assets by `(workspace_id, created_at desc)` and `(workspace_id, sha256)`; versions by `(project_id, created_at desc)`. Start with one primary and point-in-time recovery; read replicas are unnecessary early.

### 9.3 Project persistence and sync protocol

The editor is local-first but cloud-backed. The document is small enough that whole snapshots are simpler and safer than sending patches over the network.

**Local write path**

- On every committed command, the in-memory canonical document updates immediately. The persistence layer writes the new snapshot (or a compact journal plus snapshot) to IndexedDB in a worker, serialized by revision so older writes never overwrite newer ones. Local save is acknowledged with a revision marker shown only when it matters (for example on error), not as noisy UI.
- The undo stack, session preferences, and cached selectors are local-only. Refresh restores the last durable local snapshot and reconnects; unsaved in-flight changes are bounded to the autosave window. A before-unload warning appears only if a local write is still pending or failed.

**Cloud write path**

- After a quiet period (~1 s) or maximum wait (~5 s) during sustained editing, the platform sends the latest full document with `baseRevision`. Explicit version save and export also flush immediately.
- The API validates the document, checks ownership and referenced asset IDs, and executes a compare-and-swap: `UPDATE projects SET doc = ..., revision = revision + 1 WHERE id = ... AND revision = baseRevision`. It returns the new revision and server timestamp.
- On `409 Conflict`, the server's version is newer. Common causes are a stale second tab or rare provider replay. The client keeps its local document, fetches the server revision, and presents a clear choice: save local as a copy, discard local and load server, or (for future collaboration) merge. It never silently overwrites. A Web Locks leader election prevents two editing tabs from racing in normal use; additional tabs open read-only or offer to take over on focus.
- Offline or failed sync keeps edits locally and retries with exponential backoff while online status is displayed. The document is the source of truth for editing; the last synced revision is a recoverable copy, not a live lock.

**Version history**

- Named versions are created explicitly by the user. Automatic checkpoints are created at coarse intervals (for example every 10 minutes of active editing or before restore) and at server-export submission.
- Each version stores a full immutable snapshot because documents are small. Retention is configurable (free plan keeps a handful plus named versions). Restore applies the old document as a new revision, preserving the timeline of history.
- Asset lifetime follows the retention rules in §8.5. `asset_references` feeds "in use by N projects/versions" warnings and GC; it is not what keeps an active library asset alive. Soft-deleted assets are collected only after grace with no references, pins, or active server exports. A server-export job records its snapshot revision and keeps its own references until terminal state.

### 9.4 API surface

All routes are versioned under `/v1`, require an authenticated workspace context, use JSON except direct object-store uploads/downloads, and are described by an OpenAPI document generated from shared schemas.

| Method and path | Purpose | Notes |
|---|---|---|
| `POST /v1/assets/upload-sessions` | Start an upload | Body: workspace, file name, declared bytes/MIME; returns `assetId`, upload ID, part URLs or request mechanism |
| `POST /v1/assets/{id}/complete-upload` | Finish multipart upload and enqueue ingest | Idempotent; verifies parts/size; returns asset state |
| `GET /v1/assets?cursor=&limit=` | List library | Cursor pagination; filter by status/kind |
| `GET /v1/assets/{id}` | Asset metadata + state + progress | Client polls while processing or subscribes via SSE |
| `POST /v1/assets/{id}/retry` | Re-enqueue a retryable failure | Authorization + state check |
| `DELETE /v1/assets/{id}` | Explicit library deletion: soft delete and start grace | Returns reference info ("used by N projects/versions"); blobs remain restorable during grace |
| `POST /v1/assets/{id}/restore` | Undo a soft delete during grace | Fails with typed error if already collected |
| `POST /v1/assets/pins` | Acquire local-export holds | Body: asset IDs, purpose `local_export`, requested TTL; returns pin IDs + expiry. Verifies workspace ownership and that assets are not collected |
| `POST /v1/assets/pins/{pinId}/renew` | Heartbeat before TTL expiry | Returns new expiry; expired or revoked pins cannot be revived for a new export |
| `DELETE /v1/assets/pins/{pinId}` | Release hold on finish, cancel, or terminal failure | Idempotent; expiry is the crash-safe fallback |
| `POST /v1/projects` | Create project | Body: title, expected `canvas`/`fps`; server initializes an empty valid document |
| `GET /v1/projects?cursor=&limit=` | List projects | Summary fields only, not full docs |
| `GET /v1/projects/{id}` | Load document + revision | Optional version query |
| `PUT /v1/projects/{id}` | Save snapshot | Body: `baseRevision`, `doc`; `200` new revision or `409` conflict |
| `POST /v1/projects/{id}/versions` | Save named version | Body: label; flushes latest document first |
| `GET /v1/projects/{id}/versions` | List versions | Cursor; metadata first, document on detail |
| `POST /v1/projects/{id}/versions/{versionId}/restore` | Restore as new revision | CAS against current revision |
| `POST /v1/projects/{id}/exports` | Phase 2 server render | Body: revision, preset ID; idempotency key; returns job |
| `GET /v1/exports/{id}` | Server export status/progress/download | Signed download only when `ready` |
| `POST /v1/exports/{id}/cancel` | Cancel server job | Idempotent |
| `POST /v1/telemetry/export-events` | Local export outcome telemetry | Sampled/typed events, no media content |

Conventions: RFC 9457-style `application/problem+json` errors with stable machine codes; `Idempotency-Key` on job/session-creating mutations; cursor pagination; request size limits; strict CORS allowlist; rate limits per user/workspace/IP on auth and write endpoints. Signed media URLs are short-lived and scoped; the API may issue signed cookies for CDN range reads instead of embedding URLs in documents.

Asset status polling is sufficient for v1 and trivial to operate. Server-Sent Events (`GET /v1/events`) can push ingest/export progress updates as a latency optimization without introducing WebSocket state into the API tier.

### 9.5 Background jobs

BullMQ on Redis is adequate for v1. Jobs carry small identifiers and a versioned payload, not documents or media. Use unique job IDs per `(assetId, pipelineVersion)` to deduplicate enqueues, exponential backoff for transient failures, bounded attempts, and a dead-letter queue with alerting. Persist user-visible job state in Postgres; the queue is a scheduling mechanism, not the source of truth.

When workflows acquire more steps and human-facing retries (server render with multiple stages, captions, billing), a durable workflow engine such as Temporal becomes justified. Do not add it for two FFmpeg jobs.

---

## 10. Security, privacy, and operational safety

Media is often private user content and FFmpeg is a large parser of untrusted input. The security model treats both the browser document and uploaded files as hostile until validated.

| Threat | Mitigation |
|---|---|
| Accessing another user's project, asset, or export | Every query scoped by authenticated workspace; role checks; authorization tests for object-level access; non-enumerable IDs are not authorization |
| Leaked media URLs | Private buckets; short-lived signed URLs/cookies scoped to an asset or workspace; no public bucket or permanent ACLs; TLS everywhere |
| Session theft / CSRF / XSS | Managed OAuth/email identity; secure `HttpOnly`, `SameSite` session cookies; CSRF protection on cookie-authenticated mutations; strict CSP, trusted types where supported, sanitized text rendered to canvas rather than injected as HTML |
| Malicious or malformed uploads | Magic-byte and stream validation, size/duration/pixel limits, workers unprivileged and network-restricted with read-only root filesystem, resource limits, timeouts, malformed-file corpus in tests |
| Command injection into media tools | Argument arrays only; no shell; generated temp names; user names never used as paths or format strings |
| Document abuse / oversized saves | Shared schema validation, strict byte limits, numeric bounds, clip/track/keyframe count limits, per-user rate limits and quotas |
| Cross-origin isolation pitfalls | Serve media with correct CORS/Range headers; deploy COOP/COEP/CORP if SharedArrayBuffer/WASM threads are introduced; keep media origin/CDN configuration tested |
| Supply-chain compromise | Lockfiles, dependency review, minimal container images, pinned FFmpeg builds and digests, SBOM, vulnerability scanning, automated dependency updates |
| Data loss or accidental deletion | Soft deletes and reference guards, Postgres PITR, object-store versioning, grace periods before blob GC, restore drill |

**Data handling.** Collect only what the product needs. Telemetry includes timings, state transitions, device/browser capability buckets, and error codes; it excludes media bytes, decoded frames, document text, and filenames unless a user explicitly submits diagnostics. Offer clear deletion for projects, assets, and account data; deleting an account removes blobs and derivative artifacts, not only database rows. When AI captions or other processors are added, document which vendor receives audio, retention, region, and opt-out behavior. Encryption in transit and at rest is table stakes; workspace-level customer-managed keys are a later enterprise feature, not v1.

**Abuse and cost controls.** Per-user/workspace quotas cover original storage, derivative storage, upload bytes, and AI minutes. Per-IP and per-account rate limits protect auth and write endpoints. Ingest concurrency is bounded and fair so one workspace cannot starve others. Temporary objects from abandoned multipart uploads expire automatically.

---

## 11. Reliability and observability

### 11.1 Failure playbook

| Failure | Expected behavior |
|---|---|
| Network drops while editing | Editing continues locally; status shows Offline; cloud sync retries with backoff; uploads resume by part |
| Asset still processing | Previewable when `preview_ready`; an export started early lists the blocking assets and waits or asks the user to retry when ready |
| Asset missing or deleted while used | Clip shows an explicit missing-media state; undo/restore still works while blob is within retention; export is blocked with the exact clip/asset names |
| Sync conflict (409) | Local document is preserved; user chooses save-as-copy, load server, or cancel. No silent overwrite or lost branch |
| Worker crashes or job transiently fails | Queue redelivers after visibility timeout with idempotent processing; retries bounded; terminal failure is recorded and surfaced |
| Decoder error during preview | Reset decoder and retry once from the target keyframe; recreate worker if needed; optionally fall back to software decoder/lower quality; persistent failure shows a placeholder on that layer |
| GPU context lost | Recreate compositor backend, invalidate texture/render-target caches, re-render current frame; document and undo state remain intact |
| Audio context suspended or device changes | Resume requires user gesture; rebuild audio output graph on device change; resync preview from current playhead frame |
| Export encoder error | Abort export, release resources, delete temp output, report typed reason with retry/alternative. Never finalize a partial file as success |
| Export tab closed or crashes | Local temp output is discarded; project is intact; user can reopen and export again. Durable behavior arrives with Phase 2 server rendering |
| Disk/OPFS quota exhausted | Preflight storage estimate and warn; clear disposable caches; export can stream to a user-chosen file where possible; never evict the only copy of unsaved work silently |
| Sustained preview lag | Scheduler drops video frames to preserve audio; UI indicates reduced preview quality rather than letting A/V drift; export remains frame-complete |

Every user-visible failure has a stable error code, a plain-language explanation, and a next action. "Something went wrong" is reserved for truly unexpected bugs and is paired with a trace/report ID.

### 11.2 Telemetry and dashboards

Use OpenTelemetry-compatible traces/metrics/logs in the API and workers, structured logs with request/job IDs, and a privacy-respecting client error/monitoring SDK. Emit the following on purpose:

- **Client performance:** app startup, project load, command-to-paint latency, long tasks, seek latency, playback jitter/dropped frames, decoder resets, cache hit rate, memory samples.
- **Capabilities and export:** browser version, OS, GPU vendor/driver bucket, WebGL backend, hardware/software codec choice, self-test outcome, export preset, per-stage duration, frames rendered, failure code, app version.
- **Cloud health:** API request rate/latency/error rate by route, DB pool and slow queries, queue depth/age, ingest success rate and phase duration by source properties, storage growth, job retries/dead letters.

Alerts worth waking someone for: sync/save error spike, ingest failure rate regression, queue age beyond SLO, export success rate drop for a browser/GPU bucket after release, API 5xx spike, storage quota exhaustion, auth anomaly. Dashboards by app release allow fast rollback of an engine or shader change.

### 11.3 Test strategy

The engine's pure boundary makes correctness testable without heavy browser automation; the browser still needs real-hardware tests.

| Layer | What is tested | How |
|---|---|---|
| Engine unit and property tests | Time mapping, active clip selection, keyframes/easing, split/trim/move invariants, inverse patches, snapping, schema migrations | Vitest/Jest-style runner plus property-based tests (fast-check) over random valid command sequences; undo then redo must reproduce the document exactly |
| Renderer conformance | Shader math, text layout/raster, blend modes, fades, color handling, z-order | Pure reference calculations where possible; golden frame PNGs with perceptual tolerance |
| Golden projects and export | Multi-track 60 s fixtures at 30/60 fps, motion scenes, non-Latin text, portrait/landscape sources, mono/stereo audio | Render every frame at export settings; compare to approved images/audio checks; probe exported MP4 for codecs, resolution, fps, frame count, duration; decode independently with FFmpeg to catch corrupt streams |
| End-to-end browser | Upload placeholder, timeline gestures, keyboard shortcuts, undo, refresh recovery, autosave conflict, local export download, error states | Playwright on real Chromium with synthetic media generated by a fixture script; hardware-dependent tests on a small device lab or self-hosted GPU runners |
| Fault injection | Offline mid-edit, lost upload part, decoder reset, worker crash, corrupt media, 409 conflict, storage quota, cancel export | Toxiproxy/network shaping and injectable adapters; worker kill/restart tests |
| Backend | Authorization matrix, CAS concurrency, validation limits, upload completion idempotency, job retries, GC reference safety | Integration tests against real Postgres/Redis/MinIO containers; load tests for queue/autosave endpoints |
| Security | Malicious media corpus, injection payloads, XSS in names/text, IDOR, rate limits | Fuzz/negative tests plus external review before public beta |

A **"golden reel"** is the release gate: a 60 s vertical project using four visual layers (video PiP, image/sticker, animated text, main video with cuts), two audio layers, fades, filters, and keyframes. It must load, scrub, play, export, and match conformance on every supported device class. Keep the fixture files and expected results versioned.

---

## 12. Delivery roadmap

Estimates assume a small cross-functional team of roughly 4–6 engineers (frontend/engine, backend/media, platform) plus product design and shared QA/DevOps. They are planning ranges, not commitments; a solo generalist should expect several months longer. Build vertical slices so performance and parity risks surface in week two, not month four.

### Phase 0 — Prove the risky physics (weeks 1–2)

Goal: evidence that desktop Chromium can deliver the promised preview and export experience on target hardware.

- Build a capability probe page and a minimal end-to-end spike: decode a normalized H.264 proxy with WebCodecs → composite three layers in a WebGL2 worker with text → play with Web Audio → offline-encode 60 s at 1080p30 and 1080p60 with H.264/AAC → mux MP4. Run it on at least five laptops spanning integrated GPUs and one Mac.
- Prototype the FFmpeg derivative pipeline on representative phone media: H.264 VFR, HEVC, rotated portrait, 4K, mono/stereo music, image and audio-only inputs.
- Create the golden-project fixture and frame/audio comparison harness. Measure seek latency, dropped frames, memory, export wall time, and encoder success by device. Decide codec/profile/bitrate defaults from data.
- **Exit gate:** reference hardware meets or is close enough to the targets, with a credible path for unsupported devices. If not, keep engine/API contracts and move export to server before further UI work.

### Phase 1 — Engine and media spine (weeks 3–7)

- Implement shared schema, integer time module, pure evaluator, core commands, inverse-patch undo, snapping, and migration harness with strong unit/property tests.
- Ship account/workspace/project CRUD, local persistence, cloud revision sync, resumable upload, object storage, ingest queue, derivatives, and asset status UI.
- Build the editor shell: library, preview canvas, basic timeline with main video track, play/pause/seek, one proxy layer, and a minimal inspector.
- **Exit gate:** a user can upload phone clips, cut a simple vertical reel, refresh without losing work, and play preview smoothly on reference hardware. Internal dogfood starts.

### Phase 2 — Professional editing surface (weeks 8–12)

- Multi-layer compositing, images/stickers/shapes, styled Unicode text with bundled fonts and caching, transforms, fades, filters, keyframing, audio graph with waveforms, gain/fades, and limiter.
- Full local export pipeline with capability gate, offline audio mix, backpressure, progress/ETA/cancel, atomic output and validation; export conformance suite running in CI and on device lab.
- Keyboard shortcuts, command palette basics, drag/trim ergonomics, snapping highlights, empty/error/loading states, responsive timeline zoom, memory budgets and eviction.
- **Exit gate:** golden reel exports from multiple devices within budget; preview/export frame conformance passes; alpha usable for real reels.

### Phase 3 — Private beta hardening (weeks 13–17)

- Named version history and restore, conflict UX, asset reference safety and GC, quotas/rate limits, telemetry dashboards/alerts, privacy and deletion flows, security review and malicious-media testing.
- Performance soak tests, crash/error recovery drills, onboarding/help, accessibility pass (keyboard navigation, focus, labels, reduced-motion considerations), billing hooks if needed for beta.
- **Exit gate:** public-beta readiness on supported browsers, no open severity-1 data-loss/security bugs, SLO dashboards live, rollback plan for client releases.

### After GA — choose by measured demand

1. **Auto-captions:** upload preview audio to an ASR provider or self-hosted model → word-level timestamps → editable caption model → text clips rendered by the same engine. Caption editing and script-based timing are product features, not a thin API wrapper.
2. **Server rendering / durable export:** only after the parity approach passes its spike and capability telemetry shows enough excluded or failed devices.
3. **Richer effects and templates:** shared shader/text/transition library, parameterized templates with asset slots, background removal via WebGPU/worker ML only when it stays interactive.
4. **Collaboration:** Yjs or equivalent on the document, presence, comments, permissions; commands remain the mutation layer. Expect dedicated design and testing.
5. **Mobile web/tablet and additional browsers:** only after capability data and a smaller preview quality tier make the experience credible. Native wrappers are a separate decision.

---

## 13. Risk register and decisions to confirm

### 13.1 Biggest risks and mitigations

| Risk | Why it matters | Mitigation |
|---|---|---|
| WebCodecs hardware encode varies by GPU/driver/browser and changes over time | Export could fail or be slow on a device that reports support | Real self-test, per-device telemetry, pinned browser CI, software fallback path, server fallback spike, clear gating |
| Preview and export drift | Users see one video and download another; destroys trust | One engine + renderer, frozen snapshots, golden frames every release, no second FFmpeg-filter renderer |
| Memory leaks from `VideoFrame`, GPU textures, or audio buffers | Editors run for hours; leaks cause decoder stalls and crashes | Explicit ownership/close in `finally`, bounded caches and queues, soak tests, memory telemetry |
| Ingest latency and CPU cost for diverse phone media | Long waits make the product feel like a converter instead of an editor | Two-phase derivatives, remux conformant sources, proxy-first autoscaling workers, progress clarity, conformance fixtures |
| Font shaping and text differences | Reels depend heavily on styled multilingual text; broken Indic/emoji rendering is immediately visible | Bundled licensed fonts, browser shaping, rasterization at target scale, script test matrix, same engine for export |
| Feature gravity toward a full NLE | Team spreads thin and misses the speed/reliability bar | Freeze scope by phase; defer retiming, masks, HDR, collaboration; evaluate against golden reel and SLOs |
| Client-only export reliability | Closed tab or unsupported browser blocks final delivery | Snapshot/atomic output, clear warnings, crash-safe project; Phase 2 server job when justified |
| Storage growth from originals, masters, and previews | Long-term cost can exceed compute savings | Quotas, dedupe by hash, lifecycle rules, derivative rebuild versions, telemetry on storage per asset |

### 13.2 Assumptions to confirm before committing the team

1. **Primary users:** creators editing on desktop/laptop browsers, not phones or tablets at launch. Vertical reels up to 60 s are the dominant workload. If mobile editing is a launch requirement, the browser choice and performance plan must change.
2. **Browser support:** latest stable desktop Chrome and Edge are acceptable at GA; unsupported browsers are explicitly gated for export. A no-install web experience is mandatory, and a PWA wrapper is optional convenience.
3. **Export location:** local-first final export is acceptable for launch; durable/server export is a fast-follow if device coverage or demand requires it. If every export must survive tab closure from day one, move the Phase 2 renderer spike into Phase 0/1.
4. **Media support:** SDR 8-bit phone footage up to 4K/60 is sufficient for launch; HDR is not a must-have. If iPhone HDR is a primary input, plan tone mapping and a color test lab earlier.
5. **Feature priority after core editing:** auto-captions, templates, or collaboration — pick one first. Captions are usually the highest-value next step for short-form social reels; each option adds meaningfully different infrastructure.
6. **Team and stack:** the team is comfortable with TypeScript/React and can own WebGL/WebCodecs and FFmpeg operations. If the team is stronger in native/C++, the same blueprint applies with a Rust/C++ shared compositor considered earlier.
7. **Commercial constraints:** storage/export quotas, data region, and retention requirements should be set before billing integration; they influence ingest retention and vendor choices but not the core architecture.

---

## Appendix A — Frame and audio timestamp checklist

Use this as a review checklist for every renderer/export change.

- Timeline validity uses `0 ≤ frame < durationFrames`; intervals are half-open.
- Clip-local frame is `frame − clip.start`; never persist elapsed fractional seconds.
- Source selection is `sourceInFrame + localFrame × (60 / projectFps)` against the normalized 60 fps master; VFR assets never reach the client. The same formula drives preview and export.
- Keyframe interpolation uses clip-local integer frames and deterministic easing; the first keyframe holds before its position, the last holds after.
- Audio clip starts and trims map to whole 48 kHz sample counts at 48,000 / projectFps samples per frame; `sourceInSample` plus the local sample offset addresses the master. Fades ramp per sample.
- Export submits exactly `durationFrames` frames in order with WebCodecs timestamp `round(frame × 1_000_000 / fps)` microseconds and explicit duration; the muxer uses an exact frame-rate-derived video timescale so rounding never accumulates. The encoder is flushed before finalization.
- AAC priming/edit lists are handled by the muxer; output duration matches video within one audio frame.
- Every `VideoFrame` and `AudioData` is closed on success, error, cancellation, and stale-request paths.
- A missing frame, decoder failure, or encoder failure aborts export with a typed error; it is never papered over with a dropped or black frame.
- New shader, font, easing, or preset behavior updates the golden conformance fixtures and the engine version recorded in export telemetry.

## Appendix B — What not to build in v1

- A custom video codec, demuxer for every container, or browser media stack from scratch. Normalize server-side and use WebCodecs for the predictable clients.
- A real-time multiplayer CRDT layer, comment threads, or presence indicators.
- A general-purpose node graph for effects. A typed shader/pass library covers reel effects with far less UI and validation complexity.
- Microservices, Kubernetes, or a custom GPU render farm before usage data shows a bottleneck the modular monolith and local export cannot handle.
- A second export implementation using FFmpeg filter expressions to "save time." It will drift and cost more to maintain than the single-engine discipline it replaces.
