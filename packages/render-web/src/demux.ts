import MP4Box from "mp4box";

export interface DemuxedSample {
  data: Uint8Array;
  /** Presentation timestamp in microseconds. */
  timestampUs: number;
  durationUs: number;
  isSync: boolean;
}

export interface DemuxedVideo {
  codec: string;
  description?: Uint8Array;
  codedWidth: number;
  codedHeight: number;
  timescale: number;
  samples: DemuxedSample[];
  /** Indices into `samples` that are sync samples in decode order. */
  syncSamples: number[];
  durationUs: number;
}

/**
 * Demux a complete normalized MP4 into WebCodecs chunks. Phase 0/1 assets are
 * short local files; later phases replace this with range-backed progressive
 * parsing behind the same result shape.
 */
export function demuxMp4Video(bytes: ArrayBuffer): Promise<DemuxedVideo> {
  return new Promise((resolve, reject) => {
    const file = MP4Box.createFile();
    let info: Awaited<ReturnType<typeof create>> | null = null;
    const samples: DemuxedSample[] = [];
    const syncSamples: number[] = [];
    const trackId = { value: -1 };
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      try { file.stop(); } catch { /* ignore */ }
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    function create() {
      return new Promise<{ codec: string; description?: Uint8Array; codedWidth: number; codedHeight: number; timescale: number; durationUs: number }>((res, rej) => {
        file.onReady = (readyInfo) => {
          try {
            const track = readyInfo.videoTracks[0];
            if (!track) throw new Error("MP4 has no video track");
            trackId.value = track.id;
            const trak = file.getTrackById(track.id);
            let description: Uint8Array | undefined;
            for (const entry of trak?.mdia?.minf?.stbl?.stsd?.entries ?? []) {
              const box = entry.avcC ?? entry.hvcC;
              if (!box) continue;
              const stream = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN);
              box.write(stream);
              // DataStream prefixes configuration boxes with their 8-byte header.
              description = new Uint8Array(stream.buffer.slice(8));
              break;
            }
            file.setExtractionOptions(track.id, null, { nbSamples: 1_000_000, rapAlignement: false });
            file.start();
            res({
              codec: track.codec,
              ...(description && description.byteLength > 0 ? { description } : {}),
              codedWidth: track.video?.width ?? 0,
              codedHeight: track.video?.height ?? 0,
              timescale: track.timescale,
              durationUs: Math.round((track.duration / track.timescale) * 1_000_000),
            });
          } catch (e) { rej(e); }
        };
        file.onError = (e) => rej(new Error(`MP4 demux error: ${e}`));
        const buffer = bytes.slice(0) as ArrayBuffer & { fileStart: number };
        buffer.fileStart = 0;
        try { file.appendBuffer(buffer); file.flush(); } catch (e) { rej(e); }
      });
    }
    file.onSamples = (_id, _user, incoming) => {
      for (const s of incoming) {
        const index = samples.length;
        if (s.is_sync) syncSamples.push(index);
        samples.push({
          data: s.data instanceof Uint8Array ? s.data : new Uint8Array(s.data as unknown as ArrayBuffer),
          timestampUs: Math.round((s.cts * 1_000_000) / s.timescale),
          durationUs: Math.round((s.duration * 1_000_000) / s.timescale),
          isSync: Boolean(s.is_sync),
        });
      }
    };
    info = null;
    create().then((meta) => {
      info = meta;
      // Samples are delivered synchronously by mp4box when extraction starts,
      // but yield one task in case a build emits them asynchronously.
      const finish = () => {
        if (settled) return;
        if (samples.length === 0) return fail(new Error("No video samples extracted"));
        settled = true;
        resolve({ ...meta, samples, syncSamples, durationUs: Math.max(meta.durationUs, ...samples.map((s) => s.timestampUs + s.durationUs)) });
      };
      if (samples.length > 0) finish();
      else setTimeout(finish, 25);
    }).catch(fail);
  });
}

export function avcCodecString(codec: string): string {
  return codec.startsWith("avc1") ? codec : "avc1.640028";
}
