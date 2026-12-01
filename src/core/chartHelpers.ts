import type { Note } from '../store/useChartStore';

export interface NotePosition {
  tick: number;
  lane: number;
}

/**
 * Returns true when `note` lies within an active Star Power phrase in `visibleNotes`.
 */
export function isNoteInsideStarPower(note: Note, visibleNotes: Note[]): boolean {
  return visibleNotes.some(
    (phrase) =>
      phrase.type === 'star_power' &&
      phrase.duration > 0 &&
      note.tick >= phrase.tick &&
      note.tick <= phrase.tick + phrase.duration
  );
}

/**
 * Computes updated note positions for a multi-selection drag while preventing
 * overlapping notes or Open Note (lane 7) mutual-exclusion violations.
 * Returns `null` when the target offset would cause a collision.
 */
export function moveSelectedNotesSafely(
  allNotes: Note[],
  selectedIds: Set<string>,
  originalPositions: Map<string, NotePosition>,
  tickDiff: number,
  laneDiff: number,
  activeInstrument: Note['instrument'],
  activeDifficulty: Note['difficulty'],
  laneCount: number = 5
): Note[] | null {
  if (selectedIds.size === 0) return null;

  const movedPositions = new Map<string, NotePosition>();
  const movedOccupancy = new Set<string>();
  const movedOpenTicks = new Set<number>();
  const movedFrettedTicks = new Set<number>();

  for (const id of selectedIds) {
    const orig = originalPositions.get(id);
    if (!orig) continue;

    const newTick = Math.max(0, orig.tick + tickDiff);
    const newLane =
      activeInstrument === 'vocals'
        ? 0
        : orig.lane === 7
          ? 7
          : Math.min(laneCount - 1, Math.max(0, orig.lane + laneDiff));

    const key = `${newTick}-${newLane}`;
    if (movedOccupancy.has(key)) {
      return null;
    }
    if (newLane === 7 && movedFrettedTicks.has(newTick)) {
      return null;
    }
    if (newLane !== 7 && movedOpenTicks.has(newTick)) {
      return null;
    }

    movedOccupancy.add(key);
    if (newLane === 7) {
      movedOpenTicks.add(newTick);
    } else {
      movedFrettedTicks.add(newTick);
    }
    movedPositions.set(id, { tick: newTick, lane: newLane });
  }

  // Check collisions against stationary notes in the same active track
  for (const note of allNotes) {
    if (
      selectedIds.has(note.id) ||
      note.instrument !== activeInstrument ||
      note.difficulty !== activeDifficulty
    ) {
      continue;
    }

    const stationaryKey = `${note.tick}-${note.lane}`;
    if (movedOccupancy.has(stationaryKey)) {
      return null;
    }
    if (note.lane === 7 && movedFrettedTicks.has(note.tick)) {
      return null;
    }
    if (note.lane !== 7 && movedOpenTicks.has(note.tick)) {
      return null;
    }
  }

  return allNotes.map((note) => {
    const nextPos = movedPositions.get(note.id);
    return nextPos ? { ...note, tick: nextPos.tick, lane: nextPos.lane } : note;
  });
}

/**
 * Hit-tests visible notes against canvas pixel coordinates (`x`, `y`).
 */
export function findNoteAtCanvasPoint(params: {
  x: number;
  y: number;
  visibleNotes: Note[];
  canvasWidth: number;
  canvasHeight: number;
  laneCount: number;
  laneWidth: number;
  tickToY: (tick: number, height: number) => number;
  getCanvasX: (lane: number, width: number) => number;
  tolerancePx?: number;
}): Note | undefined {
  const {
    x,
    y,
    visibleNotes,
    canvasWidth,
    canvasHeight,
    laneCount,
    laneWidth,
    tickToY,
    getCanvasX,
    tolerancePx = 18,
  } = params;

  const totalHighwayWidth = laneCount * laneWidth;
  const startX = (canvasWidth - totalHighwayWidth) / 2;

  return visibleNotes.find((note) => {
    const noteY = tickToY(note.tick, canvasHeight);
    if (note.lane === 7 || note.type === 'kick_pedal' || (note.instrument === 'drums' && note.lane === 0)) {
      const withinHighwayX = x >= startX && x <= startX + totalHighwayWidth;
      const withinY = Math.abs(y - noteY) < Math.min(14, tolerancePx);
      return withinHighwayX && withinY;
    }

    const noteX =
      note.instrument === 'vocals'
        ? startX + totalHighwayWidth / 2
        : getCanvasX(note.lane, canvasWidth) + laneWidth / 2;

    const hitRadius = note.instrument === 'vocals' ? Math.max(tolerancePx, 28) : tolerancePx;
    if (note.instrument === 'vocals') {
      return Math.abs(x - noteX) <= hitRadius && Math.abs(y - noteY) <= 14;
    }

    return Math.hypot(x - noteX, y - noteY) < tolerancePx;
  });
}
