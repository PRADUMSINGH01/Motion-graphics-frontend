declare module "mp4box" {
  export interface MP4MediaTrack {
    id: number;
    codec: string;
    timescale: number;
    duration: number;
    nb_samples: number;
    video?: { width: number; height: number };
    audio?: { sample_rate: number; channel_count: number; sample_size: number };
  }
  export interface MP4Info {
    duration: number;
    timescale: number;
    videoTracks: MP4MediaTrack[];
    audioTracks: MP4MediaTrack[];
  }
  export interface MP4Sample {
    number: number;
    data: Uint8Array;
    is_sync: boolean;
    cts: number;
    dts: number;
    duration: number;
    timescale: number;
  }
  export interface MP4File {
    onReady?: (info: MP4Info) => void;
    onError?: (error: string) => void;
    onSamples?: (trackId: number, user: unknown, samples: MP4Sample[]) => void;
    appendBuffer(buffer: ArrayBuffer & { fileStart: number }): number;
    flush(): void;
    start(): void;
    stop(): void;
    setExtractionOptions(trackId: number, user?: unknown, options?: { nbSamples?: number; rapAlignement?: boolean }): void;
    getTrackById(trackId: number): any;
  }
  export class DataStream {
    constructor(arrayBuffer?: ArrayBuffer, byteOffset?: number, endianness?: boolean);
    static BIG_ENDIAN: boolean;
    static LITTLE_ENDIAN: boolean;
    buffer: ArrayBuffer;
  }
  const MP4Box: {
    createFile(): MP4File;
    DataStream: typeof DataStream;
  };
  export default MP4Box;
}
