export const PEAKS_MAGIC = "REELPK01";
export const PEAKS_HEADER_BYTES = 32;
export const PEAKS_DEFAULT_BINS_PER_SECOND = 100;

export interface PeakLevel {
  bins: number;
  min: Float32Array;
  max: Float32Array;
  rms: Float32Array;
}

export interface PeakPyramid {
  sampleRate: number;
  channels: number;
  binsPerSecond: number;
  levels: PeakLevel[];
}

/** Computes min/max/RMS over interleaved Float32 PCM, with each coarser level halving resolution. */
export function computePeaks(samples: Float32Array, channels: number, sampleRate: number, binsPerSecond = PEAKS_DEFAULT_BINS_PER_SECOND, levelCount = 4): PeakPyramid {
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) throw new RangeError("Invalid channel count");
  if (samples.length % channels !== 0) throw new RangeError("PCM length is not a multiple of channel count");
  const frames = samples.length / channels;
  const baseBins = Math.max(1, Math.ceil((frames * binsPerSecond) / sampleRate));
  const levels: PeakLevel[] = [];
  let bins = baseBins;
  for (let level = 0; level < levelCount; level++) {
    const min = new Float32Array(bins).fill(Infinity);
    const max = new Float32Array(bins).fill(-Infinity);
    const sums = new Float64Array(bins);
    const counts = new Uint32Array(bins);
    for (let frame = 0; frame < frames; frame++) {
      // Exact integer mapping of frame to bin; empty bins stay zeroed below.
      const bin = Math.min(bins - 1, Math.floor((frame * bins) / frames));
      let squareSum = 0;
      for (let ch = 0; ch < channels; ch++) {
        const sample = samples[frame * channels + ch] ?? 0;
        if (sample < min[bin]!) min[bin] = sample;
        if (sample > max[bin]!) max[bin] = sample;
        squareSum += sample * sample;
      }
      sums[bin] = (sums[bin] ?? 0) + squareSum;
      counts[bin] = (counts[bin] ?? 0) + channels;
    }
    const rms = new Float32Array(bins);
    for (let i = 0; i < bins; i++) {
      if (counts[i] === 0) { min[i] = 0; max[i] = 0; rms[i] = 0; }
      else rms[i] = Math.sqrt(sums[i]! / counts[i]!);
    }
    levels.push({ bins, min, max, rms });
    if (bins <= 1) break;
    bins = Math.ceil(bins / 2);
  }
  return { sampleRate, channels, binsPerSecond, levels };
}

export function encodePeaks(p: PeakPyramid): Buffer {
  const chunks: Buffer[] = [];
  const header = Buffer.alloc(PEAKS_HEADER_BYTES);
  header.write(PEAKS_MAGIC, 0, "ascii");
  header.writeUInt32LE(p.sampleRate, 8);
  header.writeUInt32LE(p.channels, 12);
  header.writeUInt32LE(p.binsPerSecond, 16);
  header.writeUInt32LE(p.levels.length, 20);
  header.writeUInt32LE(0, 24);
  header.writeUInt32LE(0, 28);
  chunks.push(header);
  for (const level of p.levels) {
    const count = Buffer.alloc(4);
    count.writeUInt32LE(level.bins, 0);
    chunks.push(count);
    for (const array of [level.min, level.max, level.rms]) {
      const buf = Buffer.alloc(array.length * 4);
      for (let i = 0; i < array.length; i++) buf.writeFloatLE(array[i]!, i * 4);
      chunks.push(buf);
    }
  }
  return Buffer.concat(chunks);
}

export function decodePeaks(input: Uint8Array): PeakPyramid {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < PEAKS_HEADER_BYTES || buf.toString("ascii", 0, 8) !== PEAKS_MAGIC) throw new Error("Invalid peaks file");
  const sampleRate = buf.readUInt32LE(8);
  const channels = buf.readUInt32LE(12);
  const binsPerSecond = buf.readUInt32LE(16);
  const levelCount = buf.readUInt32LE(20);
  if (levelCount > 16) throw new Error("Invalid peaks level count");
  let offset = PEAKS_HEADER_BYTES;
  const levels: PeakLevel[] = [];
  for (let l = 0; l < levelCount; l++) {
    if (offset + 4 > buf.length) throw new Error("Truncated peaks file");
    const bins = buf.readUInt32LE(offset);
    offset += 4;
    const bytes = bins * 4;
    if (offset + bytes * 3 > buf.length) throw new Error("Truncated peaks data");
    const read = (): Float32Array => {
      const out = new Float32Array(bins);
      for (let i = 0; i < bins; i++) out[i] = buf.readFloatLE(offset + i * 4);
      offset += bytes;
      return out;
    };
    const min = read();
    const max = read();
    const rms = read();
    levels.push({ bins, min, max, rms });
  }
  return { sampleRate, channels, binsPerSecond, levels };
}
