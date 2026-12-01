import { describe, expect, it } from 'vitest';
import { analyzeChannelPeaks } from '../peakAnalyzer';

describe('analyzeChannelPeaks', () => {
  it('returns empty array on silent or invalid audio buffers', () => {
    const silence = new Float32Array(44100);
    expect(analyzeChannelPeaks(silence, 44100, 120, 192, 'guitar')).toEqual([]);
    expect(analyzeChannelPeaks(new Float32Array(0), 44100, 120, 192, 'guitar')).toEqual([]);
    expect(analyzeChannelPeaks(silence, 0, 120, 192, 'guitar')).toEqual([]);
  });

  it('detects RMS transients, snaps ticks to 1/16 grid, and deduplicates overlapping lanes', () => {
    const sampleRate = 44100;
    const buffer = new Float32Array(sampleRate * 2); // 2 seconds

    // Inject loud burst around t = 0.5s (at 120 BPM & 192 TPB -> 192 ticks)
    const burstStart = Math.floor(sampleRate * 0.5);
    const burstLen = Math.floor(sampleRate * 0.05);
    for (let i = burstStart; i < burstStart + burstLen; i++) {
      buffer[i] = 0.5;
    }

    const guitarPeaks = analyzeChannelPeaks(buffer, sampleRate, 120, 192, 'guitar');
    expect(guitarPeaks.length).toBeGreaterThan(0);
    guitarPeaks.forEach((p) => {
      expect(p.tick % 48).toBe(0);
      expect(p.confidence).toBeGreaterThanOrEqual(0.7);
      expect(p.confidence).toBeLessThanOrEqual(0.99);
    });

    const vocalPeaks = analyzeChannelPeaks(buffer, sampleRate, 120, 192, 'vocals');
    expect(vocalPeaks.length).toBeGreaterThan(0);
    vocalPeaks.forEach((p) => {
      expect(p.lane).toBe(0);
    });
  });

  it('maps drums lane 0 transients to kick_pedal', () => {
    const sampleRate = 44100;
    const buffer = new Float32Array(sampleRate * 3);

    // Inject periodic transients every 0.25s
    for (let beat = 1; beat <= 10; beat++) {
      const start = Math.floor(sampleRate * beat * 0.25);
      for (let j = 0; j < Math.floor(sampleRate * 0.045); j++) {
        buffer[start + j] = 0.6;
      }
    }

    const drumPeaks = analyzeChannelPeaks(buffer, sampleRate, 120, 192, 'drums');
    expect(drumPeaks.length).toBeGreaterThan(0);
    drumPeaks.forEach((p) => {
      if (p.lane === 0) {
        expect(p.type).toBe('kick_pedal');
      } else {
        expect(p.type).toBe('strum');
      }
    });
  });
});
