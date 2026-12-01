import { describe, expect, it } from 'vitest';
import {
  findNoteAtCanvasPoint,
  isNoteInsideStarPower,
  moveSelectedNotesSafely,
} from '../chartHelpers';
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

describe('chartHelpers', () => {
  describe('isNoteInsideStarPower', () => {
    it('detects notes inside active star_power phrase without mutating note types', () => {
      const phrase = makeNote({ id: 'sp', tick: 192, duration: 384, type: 'star_power' });
      const hopoInside = makeNote({ id: 'n1', tick: 384, lane: 1, type: 'hopo' });
      const outside = makeNote({ id: 'n2', tick: 768, lane: 2, type: 'tap' });

      expect(isNoteInsideStarPower(hopoInside, [phrase, hopoInside, outside])).toBe(true);
      expect(isNoteInsideStarPower(outside, [phrase, hopoInside, outside])).toBe(false);
    });
  });

  describe('moveSelectedNotesSafely', () => {
    it('moves selected notes when destination cells are free', () => {
      const n1 = makeNote({ id: 'n1', tick: 192, lane: 0 });
      const n2 = makeNote({ id: 'n2', tick: 384, lane: 4 });

      const moved = moveSelectedNotesSafely(
        [n1, n2],
        new Set(['n1']),
        new Map([['n1', { tick: 192, lane: 0 }]]),
        192,
        1,
        'guitar',
        'expert'
      );

      expect(moved).not.toBeNull();
      expect(moved![0]).toMatchObject({ id: 'n1', tick: 384, lane: 1 });
      expect(moved![1]).toMatchObject({ id: 'n2', tick: 384, lane: 4 });
    });

    it('blocks move that collides with a stationary note or violates Open Note exclusivity', () => {
      const selected = makeNote({ id: 'n1', tick: 192, lane: 0 });
      const stationary = makeNote({ id: 'n2', tick: 384, lane: 1 });
      const openNote = makeNote({ id: 'n3', tick: 576, lane: 7 });

      const directCollision = moveSelectedNotesSafely(
        [selected, stationary],
        new Set(['n1']),
        new Map([['n1', { tick: 192, lane: 0 }]]),
        192,
        1,
        'guitar',
        'expert'
      );
      expect(directCollision).toBeNull();

      const openCollision = moveSelectedNotesSafely(
        [selected, openNote],
        new Set(['n1']),
        new Map([['n1', { tick: 192, lane: 0 }]]),
        384,
        0,
        'guitar',
        'expert'
      );
      expect(openCollision).toBeNull();
    });
  });

  describe('findNoteAtCanvasPoint', () => {
    const laneCount = 5;
    const laneWidth = 55;
    const width = 800;
    const height = 600;
    const getCanvasX = (lane: number, w: number) => (w - laneCount * laneWidth) / 2 + lane * laneWidth;
    const tickToY = (tick: number, h: number) => h * 0.8 - tick;

    it('hits centered vocal pills and full-width drum kick pedals', () => {
      const vocal = makeNote({ id: 'v1', tick: 100, lane: 0, instrument: 'vocals' });
      const kick = makeNote({ id: 'k1', tick: 200, lane: 0, instrument: 'drums', type: 'kick_pedal' });

      // Click at center highway X (400) for vocal pill (note.lane is 0)
      const hitVocal = findNoteAtCanvasPoint({
        x: 400,
        y: tickToY(100, height),
        visibleNotes: [vocal],
        canvasWidth: width,
        canvasHeight: height,
        laneCount,
        laneWidth,
        tickToY,
        getCanvasX,
      });
      expect(hitVocal?.id).toBe('v1');

      // Click on rightmost lane of highway for kick pedal
      const hitKick = findNoteAtCanvasPoint({
        x: getCanvasX(4, width) + 20,
        y: tickToY(200, height),
        visibleNotes: [kick],
        canvasWidth: width,
        canvasHeight: height,
        laneCount,
        laneWidth,
        tickToY,
        getCanvasX,
      });
      expect(hitKick?.id).toBe('k1');
    });
  });
});
