import { describe, expect, it } from 'vitest';
import { autoFixChartIssues, validateChartPlayability } from '../chartValidator';
import type { Note } from '../../store/useChartStore';

const makeNote = (overrides: Partial<Note>): Note => ({
  id: 'n1',
  tick: 0,
  lane: 0,
  duration: 0,
  difficulty: 'expert',
  instrument: 'guitar',
  type: 'strum',
  ...overrides,
});

describe('chartValidator', () => {
  it('flags overlapping sustains, 4-note guitar chords, and empty star_power phrases', () => {
    const notes: Note[] = [
      makeNote({ id: 's1', tick: 0, lane: 0, duration: 240 }),
      makeNote({ id: 's2', tick: 192, lane: 0, duration: 0 }),
      // 4-note chord at tick 384
      makeNote({ id: 'c1', tick: 384, lane: 0 }),
      makeNote({ id: 'c2', tick: 384, lane: 1 }),
      makeNote({ id: 'c3', tick: 384, lane: 2 }),
      makeNote({ id: 'c4', tick: 384, lane: 3 }),
      // Empty star_power phrase at tick 960..1344
      makeNote({ id: 'sp-empty', tick: 960, lane: 0, duration: 384, type: 'star_power' }),
      // Valid star_power phrase covering tick 384
      makeNote({ id: 'sp-valid', tick: 300, lane: 0, duration: 200, type: 'star_power' }),
    ];

    const warnings = validateChartPlayability({
      notes,
      activeInstrument: 'guitar',
      activeDifficulty: 'expert',
    });

    expect(warnings.some((w) => w.id === 'qa-overlap-s1-s2' && w.severity === 'error')).toBe(true);
    expect(warnings.some((w) => w.id === 'qa-chord-384' && w.severity === 'warning')).toBe(true);
    expect(warnings.some((w) => w.id === 'qa-empty-phrase-sp-empty')).toBe(true);
    expect(warnings.some((w) => w.id === 'qa-empty-phrase-sp-valid')).toBe(false);
  });

  it('autoFixChartIssues trims overlapping sustains and removes empty phrases', () => {
    const notes: Note[] = [
      makeNote({ id: 's1', tick: 0, lane: 0, duration: 240 }),
      makeNote({ id: 's2', tick: 192, lane: 0, duration: 0 }),
      makeNote({ id: 'sp-empty', tick: 960, lane: 0, duration: 384, type: 'star_power' }),
      makeNote({ id: 'sp-valid', tick: 0, lane: 0, duration: 250, type: 'star_power' }),
    ];

    const fixed = autoFixChartIssues(notes, 'guitar', 'expert');
    expect(fixed.find((n) => n.id === 's1')?.duration).toBe(180);
    expect(fixed.some((n) => n.id === 'sp-empty')).toBe(false);
    expect(fixed.some((n) => n.id === 'sp-valid')).toBe(true);
  });

  it('flags >2 hand drum hits while ignoring simultaneous kick pedal (lane 0)', () => {
    const notes: Note[] = [
      makeNote({ id: 'd0', tick: 192, lane: 0, instrument: 'drums', type: 'kick_pedal' }),
      makeNote({ id: 'd1', tick: 192, lane: 1, instrument: 'drums' }),
      makeNote({ id: 'd2', tick: 192, lane: 2, instrument: 'drums' }),
      makeNote({ id: 'd3', tick: 192, lane: 3, instrument: 'drums' }),
    ];

    const warnings = validateChartPlayability({
      notes,
      activeInstrument: 'drums',
      activeDifficulty: 'expert',
    });

    expect(warnings.some((w) => w.id === 'qa-drums-hands-192')).toBe(true);
  });
});
