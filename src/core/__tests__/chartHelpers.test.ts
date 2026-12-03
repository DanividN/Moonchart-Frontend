import { describe, expect, it } from 'vitest';
import {
  calculateTrackStats,
  computeCanvasHitTolerancePx,
  copyNotesSelection,
  findNoteAtCanvasPoint,
  findPencilTargetNote,
  generateLowerDifficulties,
  getGridStepTicks,
  isNoteInsideStarPower,
  mirrorSelectedNotes,
  moveSelectedNotesSafely,
  pasteNotesAtTick,
  quantizeSelectedNotes,
  resolveTargetLane,
  shiftSelectedLanes,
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

  describe('copyNotesSelection, pasteNotesAtTick, and quantizeSelectedNotes', () => {
    it('copies selected notes relative to base tick and pastes cleanly at target tick', () => {
      const n1 = makeNote({ id: 'a1', tick: 192, lane: 0, duration: 96 });
      const n2 = makeNote({ id: 'a2', tick: 384, lane: 2, duration: 0, type: 'hopo' });
      const existingAtTarget = makeNote({ id: 'ex1', tick: 768, lane: 7, type: 'open' });

      const copied = copyNotesSelection([n1, n2], new Set(['a1', 'a2']));
      expect(copied).toHaveLength(2);
      expect(copied[0].tickOffset).toBe(0);
      expect(copied[1].tickOffset).toBe(192);

      const { nextNotes, pastedIds } = pasteNotesAtTick({
        clipboard: copied,
        targetTick: 768,
        existingNotes: [n1, n2, existingAtTarget],
        activeInstrument: 'guitar',
        activeDifficulty: 'expert',
      });

      expect(pastedIds).toHaveLength(2);
      // Open note at tick 768 must be replaced by fretted note pasted at 768
      expect(nextNotes.some((n) => n.id === 'ex1')).toBe(false);
      expect(nextNotes.filter((n) => n.tick === 768)).toHaveLength(1);
      expect(nextNotes.some((n) => n.tick === 960 && n.lane === 2 && n.type === 'hopo')).toBe(true);
    });

    it('quantizes selected notes to step grid and deduplicates collisions', () => {
      const off1 = makeNote({ id: 'q1', tick: 198, lane: 1 });
      const off2 = makeNote({ id: 'q2', tick: 185, lane: 1 });
      const untouched = makeNote({ id: 'u1', tick: 505, lane: 3 });

      const result = quantizeSelectedNotes([off1, off2, untouched], new Set(['q1', 'q2']), 48);
      expect(result.filter((n) => n.tick === 192 && n.lane === 1)).toHaveLength(1);
      expect(result.find((n) => n.id === 'u1')?.tick).toBe(505);
    });

    it('mirrors and shifts selected lanes cleanly and computes peak NPS stats', () => {
      const n1 = makeNote({ id: 'm1', tick: 0, lane: 0 });
      const n2 = makeNote({ id: 'm2', tick: 192, lane: 1 });
      const n3 = makeNote({ id: 'm3', tick: 384, lane: 4 });
      const openNote = makeNote({ id: 'm4', tick: 576, lane: 7, type: 'open' });

      const mirrored = mirrorSelectedNotes([n1, n2, n3, openNote], new Set(['m1', 'm2', 'm4']));
      expect(mirrored.find((n) => n.id === 'm1')?.lane).toBe(4);
      expect(mirrored.find((n) => n.id === 'm2')?.lane).toBe(3);
      expect(mirrored.find((n) => n.id === 'm3')?.lane).toBe(4);
      expect(mirrored.find((n) => n.id === 'm4')?.lane).toBe(7);

      const shifted = shiftSelectedLanes([n1, n2, n3], new Set(['m1', 'm2', 'm3']), 1);
      expect(shifted.find((n) => n.id === 'm1')?.lane).toBe(1);
      expect(shifted.find((n) => n.id === 'm2')?.lane).toBe(2);
      expect(shifted.find((n) => n.id === 'm3')?.lane).toBe(4);

      const stats = calculateTrackStats([n1, n2, n3, openNote], [{ tick: 0, bpm: 120 }], 192);
      // 120 BPM -> ticks 0, 192, 384, 576 span 0.0s..1.5s -> 3 hits fall within 1.0s window (0, 0.5, 1.0)
      expect(stats.totalNotes).toBe(4);
      expect(stats.peakNps).toBe(3);
      expect(stats.avgNps).toBeGreaterThan(2);
    });

    it('generates progressive Hard, Medium, and Easy reductions from Expert track', () => {
      const expertTrack: Note[] = [
        makeNote({ id: 'e1', tick: 0, lane: 0, type: 'strum' }),
        makeNote({ id: 'e2', tick: 0, lane: 2, type: 'strum' }),
        makeNote({ id: 'e3', tick: 0, lane: 4, type: 'strum' }),
        makeNote({ id: 'e4', tick: 48, lane: 1, type: 'tap' }),
        makeNote({ id: 'e5', tick: 96, lane: 4, type: 'hopo' }),
        makeNote({ id: 'e6', tick: 192, lane: 3, type: 'strum' }),
        makeNote({ id: 'e7', tick: 384, lane: 4, type: 'tap' }),
      ];

      const reduced = generateLowerDifficulties(expertTrack, 'guitar', 192);
      const hard = reduced.filter((n) => n.difficulty === 'hard');
      const medium = reduced.filter((n) => n.difficulty === 'medium');
      const easy = reduced.filter((n) => n.difficulty === 'easy');

      expect(reduced.filter((n) => n.difficulty === 'expert')).toHaveLength(7);
      // Hard caps 3-note chord at tick 0 to 2 notes, skips 1/16 tap at 48, converts tap at 384 -> hopo
      expect(hard.filter((n) => n.tick === 0)).toHaveLength(2);
      expect(hard.some((n) => n.tick === 48)).toBe(false);
      expect(hard.find((n) => n.tick === 384)?.type).toBe('hopo');
      // Medium folds lane 4 -> 3, max 4 lanes, all strum
      expect(Math.max(...medium.map((n) => n.lane))).toBeLessThanOrEqual(3);
      expect(medium.every((n) => n.type === 'strum')).toBe(true);
      // Easy folds to lanes <= 2, single notes only (no chords at tick 0)
      expect(easy.filter((n) => n.tick === 0)).toHaveLength(1);
      expect(Math.max(...easy.map((n) => n.lane))).toBeLessThanOrEqual(2);
    });
  });

  describe('fine-grid drum rolls & canvas hit tolerance', () => {
    const laneCount = 5;
    const laneWidth = 55;
    const width = 800;
    const height = 600;
    const getCanvasX = (lane: number, w: number) => (w - laneCount * laneWidth) / 2 + lane * laneWidth;
    const tickToY = (tick: number, h: number) => h * 0.8 - tick;

    it('scales hit tolerance below adjacent 1/32 and 1/64 grid spacing and picks nearest note', () => {
      expect(getGridStepTicks(192, 32)).toBe(24);
      expect(getGridStepTicks(192, 64)).toBe(12);

      const tol32 = computeCanvasHitTolerancePx({ ticksPerBeat: 192, quantization: 32, zoomY: 1, snapToGrid: true });
      const tol64 = computeCanvasHitTolerancePx({ ticksPerBeat: 192, quantization: 64, zoomY: 1, snapToGrid: true });
      expect(tol32).toBeLessThan(12);
      expect(tol64).toBeLessThan(6);

      const n0 = makeNote({ id: 'r0', tick: 0, lane: 1, instrument: 'drums' });
      const n1 = makeNote({ id: 'r1', tick: 12, lane: 1, instrument: 'drums' });
      const laneCenterX = getCanvasX(1, width) + laneWidth / 2;

      const hitSecond = findNoteAtCanvasPoint({
        x: laneCenterX,
        y: tickToY(12, height) + 2,
        visibleNotes: [n0, n1],
        canvasWidth: width,
        canvasHeight: height,
        laneCount,
        laneWidth,
        tickToY,
        getCanvasX,
        tolerancePx: tol64,
      });
      expect(hitSecond?.id).toBe('r1');
    });

    it('allows placing 1/32, 1/64, freehand drum rolls and pads on kick ticks without hijacking sustain', () => {
      const kickAt0 = makeNote({ id: 'k0', tick: 0, lane: 0, instrument: 'drums', type: 'kick_pedal' });
      const snareAt0 = makeNote({ id: 's0', tick: 0, lane: 1, instrument: 'drums', type: 'strum' });
      const guitarSustain = makeNote({ id: 'g0', tick: 0, lane: 2, instrument: 'guitar', duration: 192 });

      // Drum pad at tick 0 must not be blocked by kick pedal at tick 0
      const padTargetLane = resolveTargetLane({ hoveredLane: 1, activeInstrument: 'drums', activeNoteType: 'strum' });
      expect(
        findPencilTargetNote({
          visibleNotes: [kickAt0],
          hoveredTick: 0,
          targetLane: padTargetLane,
          activeInstrument: 'drums',
          ticksPerBeat: 192,
          quantization: 32,
          snapToGrid: true,
        })
      ).toBeUndefined();

      // 1/32 (tick 24) and 1/64 (tick 12) drum roll hits in the same lane must NOT be intercepted
      expect(
        findPencilTargetNote({
          visibleNotes: [snareAt0],
          hoveredTick: 24,
          targetLane: 1,
          activeInstrument: 'drums',
          ticksPerBeat: 192,
          quantization: 32,
          snapToGrid: true,
        })
      ).toBeUndefined();

      expect(
        findPencilTargetNote({
          visibleNotes: [snareAt0],
          hoveredTick: 12,
          targetLane: 1,
          activeInstrument: 'drums',
          ticksPerBeat: 192,
          quantization: 64,
          snapToGrid: true,
        })
      ).toBeUndefined();

      // Unquantized freehand hit 8 ticks away must place a new note
      expect(
        findPencilTargetNote({
          visibleNotes: [snareAt0],
          hoveredTick: 8,
          targetLane: 1,
          activeInstrument: 'drums',
          ticksPerBeat: 192,
          quantization: 16,
          snapToGrid: false,
        })
      ).toBeUndefined();

      // Clicking exact head or guitar sustain tail still selects existing note
      expect(
        findPencilTargetNote({
          visibleNotes: [guitarSustain],
          hoveredTick: 96,
          targetLane: 2,
          activeInstrument: 'guitar',
          ticksPerBeat: 192,
          quantization: 32,
          snapToGrid: true,
        })?.id
      ).toBe('g0');
    });
  });
});
