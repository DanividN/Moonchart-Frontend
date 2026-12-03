import { describe, expect, it } from 'vitest';
import {
  computeTapTempoBpm,
  getCrossedBeatsInInterval,
  getGridLinesInRange,
  getMeasureMarkersUpTo,
  getMeasureStepTicks,
  getTimeSignatureAtTick,
  normalizeTimeSignatures,
} from '../timeUtils';

describe('timeUtils Time Signature support', () => {
  it('normalizes time signatures with tick 0 default and valid power-of-two denominators', () => {
    const normalized = normalizeTimeSignatures([
      { tick: 1152, numerator: 6, denominator: 8 },
      { tick: 576, numerator: 3, denominator: 4 },
    ]);

    expect(normalized).toEqual([
      { tick: 0, numerator: 4, denominator: 4 },
      { tick: 576, numerator: 3, denominator: 4 },
      { tick: 1152, numerator: 6, denominator: 8 },
    ]);

    expect(getTimeSignatureAtTick(0, normalized)).toEqual({ tick: 0, numerator: 4, denominator: 4 });
    expect(getTimeSignatureAtTick(700, normalized)).toEqual({ tick: 576, numerator: 3, denominator: 4 });
    expect(getTimeSignatureAtTick(1500, normalized)).toEqual({ tick: 1152, numerator: 6, denominator: 8 });
  });

  it('computes measure lengths and grid lines accurately across 3/4 and 6/8', () => {
    // 3/4 with 192 TPB -> beat = 192, measure = 576
    expect(getMeasureStepTicks({ numerator: 3, denominator: 4 }, 192)).toEqual({
      beatTicks: 192,
      measureTicks: 576,
    });
    // 6/8 with 192 TPB -> eighth beat = 96, measure = 576
    expect(getMeasureStepTicks({ numerator: 6, denominator: 8 }, 192)).toEqual({
      beatTicks: 96,
      measureTicks: 576,
    });

    const sigs = [
      { tick: 0, numerator: 3, denominator: 4 },
      { tick: 1152, numerator: 6, denominator: 8 },
    ];
    const lines = getGridLinesInRange({
      startTick: 0,
      endTick: 1728,
      ticksPerBeat: 192,
      quantization: 8, // step = 96 ticks
      timeSignatures: sigs,
    });

    const measures = lines.filter((l) => l.isMeasure);
    expect(measures.map((m) => ({ tick: m.tick, measure: m.measureNumber }))).toEqual([
      { tick: 0, measure: 1 },
      { tick: 576, measure: 2 },
      { tick: 1152, measure: 3 },
      { tick: 1728, measure: 4 },
    ]);
  });

  it('detects crossed beats and downbeats according to active time signature', () => {
    const sigs = [{ tick: 0, numerator: 3, denominator: 4 }];
    const beats = getCrossedBeatsInInterval(0, 600, 192, sigs);
    expect(beats).toEqual([
      { tick: 192, isDownbeat: false },
      { tick: 384, isDownbeat: false },
      { tick: 576, isDownbeat: true },
    ]);

    const markers = getMeasureMarkersUpTo(6000, 192, sigs, 10);
    expect(markers).toEqual([
      { tick: 0, measureNumber: 1 },
      { tick: 5760, measureNumber: 11 },
    ]);
  });

  it('computes BPM cleanly from tap timestamps and resets across pauses', () => {
    expect(computeTapTempoBpm([1000])).toBeNull();
    // 500ms apart = 120 BPM (ignoring stale tap 6s earlier)
    expect(computeTapTempoBpm([100, 6100, 6600, 7100, 7600])).toBe(120);
    // 400ms apart = 150 BPM
    expect(computeTapTempoBpm([1000, 1400, 1800, 2200])).toBe(150);
  });
});
