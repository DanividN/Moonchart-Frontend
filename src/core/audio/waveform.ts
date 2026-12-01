export interface WaveformEnvelope {
  peaks: Float32Array;
  binsPerSecond: number;
  durationSeconds: number;
}

/**
 * Computes a normalized peak-amplitude envelope at `binsPerSecond` resolution
 * from raw PCM audio samples for fast O(1) lookup during canvas rendering.
 */
export function computeWaveformEnvelope(
  channelData: Float32Array,
  sampleRate: number,
  binsPerSecond: number = 50
): WaveformEnvelope | null {
  if (channelData.length === 0 || sampleRate <= 0 || binsPerSecond <= 0) {
    return null;
  }

  const samplesPerBin = Math.max(1, Math.floor(sampleRate / binsPerSecond));
  const binCount = Math.ceil(channelData.length / samplesPerBin);
  const peaks = new Float32Array(binCount);

  let maxPeak = 0;
  for (let b = 0; b < binCount; b++) {
    const start = b * samplesPerBin;
    const end = Math.min(channelData.length, start + samplesPerBin);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const abs = Math.abs(channelData[i]);
      if (abs > peak) peak = abs;
    }
    peaks[b] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  // Normalize to [0, 1] so quiet tracks remain clearly visible on the canvas
  if (maxPeak > 0) {
    for (let b = 0; b < binCount; b++) {
      peaks[b] = peaks[b] / maxPeak;
    }
  }

  return {
    peaks,
    binsPerSecond,
    durationSeconds: channelData.length / sampleRate,
  };
}
