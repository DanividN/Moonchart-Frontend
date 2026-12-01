import { describe, expect, it } from 'vitest';
import { computeWaveformEnvelope } from '../waveform';

describe('computeWaveformEnvelope', () => {
  it('returns null for empty or invalid input', () => {
    expect(computeWaveformEnvelope(new Float32Array(0), 44100)).toBeNull();
    expect(computeWaveformEnvelope(new Float32Array(100), 0)).toBeNull();
  });

  it('computes normalized peak bins across seconds', () => {
    const sampleRate = 1000;
    const samples = new Float32Array(1000); // 1 second
    // Bin 0 (0..19ms): peak 0.25
    samples[5] = 0.25;
    // Bin 1 (20..39ms): peak -0.5 -> normalized 1.0
    samples[25] = -0.5;

    const env = computeWaveformEnvelope(samples, sampleRate, 50);
    expect(env).not.toBeNull();
    expect(env!.binsPerSecond).toBe(50);
    expect(env!.durationSeconds).toBe(1);
    expect(env!.peaks).toHaveLength(50);
    expect(env!.peaks[0]).toBeCloseTo(0.5, 5);
    expect(env!.peaks[1]).toBeCloseTo(1.0, 5);
    expect(env!.peaks[2]).toBe(0);
  });
});
