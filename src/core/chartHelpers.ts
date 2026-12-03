import type { Note } from '../store/useChartStore';
import { BPMChange, tickToSeconds } from './utils/timeUtils';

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
 * Returns the tick interval for the active beat resolution and quantization denominator.
 */
export function getGridStepTicks(ticksPerBeat: number, quantization: number): number {
  return Math.max(1, Math.round(ticksPerBeat / Math.max(1, quantization / 4)));
}

/**
 * Scales canvas jewel hit tolerance so adjacent fine grid lines (1/32, 1/48, 1/64)
 * never get hijacked by a neighboring note.
 */
export function computeCanvasHitTolerancePx(params: {
  ticksPerBeat: number;
  quantization: number;
  zoomY: number;
  snapToGrid: boolean;
  maxTolerancePx?: number;
}): number {
  const { ticksPerBeat, quantization, zoomY, snapToGrid, maxTolerancePx = 20 } = params;
  if (!snapToGrid) {
    return Math.max(4, Math.min(maxTolerancePx, 10 * zoomY));
  }
  const stepPx = getGridStepTicks(ticksPerBeat, quantization) * zoomY;
  return Math.max(4, Math.min(maxTolerancePx, stepPx * 0.45));
}

/**
 * Resolves the canonical lane where a Pencil click will land for the active instrument and note type.
 */
export function resolveTargetLane(params: {
  hoveredLane: number;
  activeInstrument: Note['instrument'];
  activeNoteType: NonNullable<Note['type']>;
}): number {
  const { hoveredLane, activeInstrument, activeNoteType } = params;
  if (activeNoteType === 'open') return 7;
  if (activeInstrument === 'drums') {
    if (activeNoteType === 'kick_pedal') return 0;
    if (hoveredLane === 0) return 1;
  }
  return hoveredLane;
}

/**
 * Finds an existing note on the target slot (exact tick head or active sustain tail) so fine-grid
 * rolls (1/24, 1/32, 1/48, 1/64) place adjacent notes instead of grabbing previous ones.
 */
export function findPencilTargetNote(params: {
  visibleNotes: Note[];
  hoveredTick: number;
  targetLane: number;
  activeInstrument: Note['instrument'];
  ticksPerBeat: number;
  quantization: number;
  snapToGrid: boolean;
}): Note | undefined {
  const { visibleNotes, hoveredTick, targetLane, activeInstrument, ticksPerBeat, quantization, snapToGrid } = params;
  const stepTicks = getGridStepTicks(ticksPerBeat, quantization);
  const headTickTolerance = snapToGrid ? 0 : Math.max(2, Math.round(ticksPerBeat / 48));
  const tailTickTolerance = snapToGrid ? Math.max(1, Math.floor(stepTicks / 2)) : headTickTolerance;

  return visibleNotes.find((n) => {
    const sameLane =
      activeInstrument === 'vocals' ||
      n.lane === targetLane ||
      (targetLane === 7 && n.lane !== 7 && Math.abs(n.tick - hoveredTick) <= headTickTolerance) ||
      (n.lane === 7 && Math.abs(n.tick - hoveredTick) <= headTickTolerance);
    if (!sameLane) return false;

    if (Math.abs(n.tick - hoveredTick) <= headTickTolerance) {
      return true;
    }
    return (
      n.duration > 0 &&
      hoveredTick > n.tick + headTickTolerance &&
      hoveredTick <= n.tick + n.duration + tailTickTolerance
    );
  });
}

/**
 * Hit-tests visible notes against canvas pixel coordinates (`x`, `y`), picking the closest match.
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

  let bestNote: Note | undefined;
  let bestDist = Infinity;

  for (const note of visibleNotes) {
    const noteY = tickToY(note.tick, canvasHeight);
    if (note.lane === 7 || note.type === 'kick_pedal' || (note.instrument === 'drums' && note.lane === 0)) {
      const withinHighwayX = x >= startX && x <= startX + totalHighwayWidth;
      const distY = Math.abs(y - noteY);
      if (withinHighwayX && distY < Math.min(14, tolerancePx) && distY < bestDist) {
        bestDist = distY;
        bestNote = note;
      }
      continue;
    }

    const noteX =
      note.instrument === 'vocals'
        ? startX + totalHighwayWidth / 2
        : getCanvasX(note.lane, canvasWidth) + laneWidth / 2;

    const hitRadius = note.instrument === 'vocals' ? Math.max(tolerancePx, 28) : tolerancePx;
    if (note.instrument === 'vocals') {
      const distY = Math.abs(y - noteY);
      if (Math.abs(x - noteX) <= hitRadius && distY <= Math.min(14, Math.max(6, tolerancePx)) && distY < bestDist) {
        bestDist = distY;
        bestNote = note;
      }
      continue;
    }

    const dist = Math.hypot(x - noteX, y - noteY);
    if (dist < tolerancePx && dist < bestDist) {
      bestDist = dist;
      bestNote = note;
    }
  }

  return bestNote;
}

export interface ClipboardNote {
  tickOffset: number;
  lane: number;
  duration: number;
  type?: Note['type'];
  lyric?: string;
  phraseStart?: boolean;
  phraseEnd?: boolean;
}

/**
 * Copies selected notes into a normalized clipboard relative to the earliest selected tick.
 */
export function copyNotesSelection(allNotes: Note[], selectedIds: Set<string>): ClipboardNote[] {
  if (selectedIds.size === 0) return [];
  const selected = allNotes
    .filter((n) => selectedIds.has(n.id))
    .sort((a, b) => a.tick - b.tick || a.lane - b.lane);

  if (selected.length === 0) return [];
  const baseTick = selected[0].tick;

  return selected.map((n) => ({
    tickOffset: n.tick - baseTick,
    lane: n.lane,
    duration: n.duration,
    type: n.type,
    lyric: n.lyric,
    phraseStart: n.phraseStart,
    phraseEnd: n.phraseEnd,
  }));
}

/**
 * Pastes clipboard notes at `targetTick` into `activeInstrument` / `activeDifficulty`,
 * avoiding exact `(tick, lane)` duplicates and preserving Open Note mutual exclusion.
 */
export function pasteNotesAtTick(params: {
  clipboard: ClipboardNote[];
  targetTick: number;
  existingNotes: Note[];
  activeInstrument: Note['instrument'];
  activeDifficulty: Note['difficulty'];
}): { nextNotes: Note[]; pastedIds: string[] } {
  const { clipboard, targetTick, existingNotes, activeInstrument, activeDifficulty } = params;
  if (clipboard.length === 0) {
    return { nextNotes: existingNotes, pastedIds: [] };
  }

  let updated = [...existingNotes];
  const pastedIds: string[] = [];
  const nonce = Date.now().toString(36);

  clipboard.forEach((item, idx) => {
    const absTick = Math.max(0, Math.round(targetTick + item.tickOffset));
    const lane = activeInstrument === 'vocals' ? 0 : item.lane;
    const isPhrase = item.type === 'star_power' || item.type === 'solo';
    const noteType =
      activeInstrument === 'drums' && lane === 0 && !isPhrase
        ? 'kick_pedal'
        : activeInstrument === 'drums' && lane === 1 && item.type === 'cymbal'
          ? 'strum'
          : lane === 7 && !isPhrase
            ? 'open'
            : item.type;

    updated = updated.filter((n) => {
      if (n.instrument !== activeInstrument || n.difficulty !== activeDifficulty || n.tick !== absTick) {
        return true;
      }
      if (!isPhrase && lane === 7 && n.type !== 'star_power' && n.type !== 'solo') {
        return false;
      }
      if (!isPhrase && n.lane === 7 && lane !== 7) {
        return false;
      }
      if (n.lane === lane && (n.type === 'star_power' || n.type === 'solo') === isPhrase) {
        return false;
      }
      return true;
    });

    const id = `paste-${nonce}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
    pastedIds.push(id);
    updated.push({
      id,
      tick: absTick,
      lane,
      duration: item.duration,
      instrument: activeInstrument,
      difficulty: activeDifficulty,
      type: noteType,
      lyric: item.lyric,
      phraseStart: item.phraseStart,
      phraseEnd: item.phraseEnd,
    });
  });

  updated.sort((a, b) => a.tick - b.tick || a.lane - b.lane);
  return { nextNotes: updated, pastedIds };
}

function deduplicateAndSortNotes(notesList: Note[]): Note[] {
  const seen = new Set<string>();
  const result: Note[] = [];
  for (const n of notesList) {
    const phraseFlag = n.type === 'star_power' || n.type === 'solo' ? n.type : 'note';
    const key = `${n.instrument}-${n.difficulty}-${n.tick}-${n.lane}-${phraseFlag}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(n);
  }
  return result.sort((a, b) => a.tick - b.tick || a.lane - b.lane);
}

/**
 * Snaps selected notes' ticks to the nearest grid interval `stepTicks`, deduplicating collisions.
 */
export function quantizeSelectedNotes(
  allNotes: Note[],
  selectedIds: Set<string>,
  stepTicks: number
): Note[] {
  if (selectedIds.size === 0 || !Number.isFinite(stepTicks) || stepTicks <= 0) {
    return allNotes;
  }

  const quantized = allNotes.map((n) => {
    if (!selectedIds.has(n.id)) return n;
    const snappedTick = Math.max(0, Math.round(n.tick / stepTicks) * stepTicks);
    return { ...n, tick: snappedTick };
  });

  return deduplicateAndSortNotes(quantized);
}

/**
 * Mirrors selected fretted notes horizontally across lanes 0..4 (0<->4, 1<->3, 2<->2).
 */
export function mirrorSelectedNotes(allNotes: Note[], selectedIds: Set<string>): Note[] {
  if (selectedIds.size === 0) return allNotes;

  const mirrored = allNotes.map((n) => {
    if (!selectedIds.has(n.id)) return n;
    if (n.type === 'star_power' || n.type === 'solo' || n.instrument === 'vocals' || n.lane === 7) {
      return n;
    }
    if (n.instrument === 'drums') {
      if (n.lane === 0) return n;
      const flipped = 5 - n.lane; // 1<->4, 2<->3
      const nextType = flipped === 1 && n.type === 'cymbal' ? 'strum' : n.type;
      return { ...n, lane: Math.max(1, Math.min(4, flipped)), type: nextType };
    }
    if (n.lane >= 0 && n.lane <= 4) {
      return { ...n, lane: 4 - n.lane };
    }
    return n;
  });

  return deduplicateAndSortNotes(mirrored);
}

/**
 * Shifts selected playable notes horizontally by `delta` lanes within instrument bounds.
 */
export function shiftSelectedLanes(allNotes: Note[], selectedIds: Set<string>, delta: number): Note[] {
  if (selectedIds.size === 0 || delta === 0) return allNotes;

  const shifted = allNotes.map((n) => {
    if (!selectedIds.has(n.id)) return n;
    if (n.type === 'star_power' || n.type === 'solo' || n.instrument === 'vocals' || n.lane === 7) {
      return n;
    }
    if (n.instrument === 'drums' && n.lane === 0) return n;
    const minLane = n.instrument === 'drums' ? 1 : 0;
    const nextLane = Math.max(minLane, Math.min(4, n.lane + delta));
    const nextType = n.instrument === 'drums' && nextLane === 1 && n.type === 'cymbal' ? 'strum' : n.type;
    return { ...n, lane: nextLane, type: nextType };
  });

  return deduplicateAndSortNotes(shifted);
}

export interface TrackStats {
  totalNotes: number;
  peakNps: number;
  avgNps: number;
}

/**
 * Computes playable note count, 1-second peak NPS, and average NPS for the visible track.
 */
export function calculateTrackStats(
  visibleNotes: Note[],
  bpms: BPMChange[],
  ticksPerBeat: number
): TrackStats {
  const playable = visibleNotes
    .filter((n) => n.type !== 'star_power' && n.type !== 'solo')
    .sort((a, b) => a.tick - b.tick);

  const totalNotes = playable.length;
  if (totalNotes === 0) {
    return { totalNotes: 0, peakNps: 0, avgNps: 0 };
  }

  const times = playable.map((n) => tickToSeconds(n.tick, bpms, ticksPerBeat));
  const span = Math.max(1.0, times[times.length - 1] - times[0]);
  const avgNps = Math.round((totalNotes / span) * 10) / 10;

  let peakNps = 1;
  let left = 0;
  for (let right = 0; right < times.length; right++) {
    while (times[right] - times[left] > 1.0) {
      left++;
    }
    const windowCount = right - left + 1;
    if (windowCount > peakNps) {
      peakNps = windowCount;
    }
  }

  return { totalNotes, peakNps, avgNps };
}

interface ReductionSpec {
  difficulty: 'hard' | 'medium' | 'easy';
  maxLane: number;
  minGapTicks: number;
  maxChordSize: number;
  downbeatChordsOnly: boolean;
  stripTap: boolean;
  stripHopo: boolean;
  stripOpen: boolean;
  keepSolo: boolean;
}

function reduceDifficultyTrack(
  expertNotes: Note[],
  instrument: Note['instrument'],
  spec: ReductionSpec,
  ticksPerBeat: number
): Note[] {
  const phrases = expertNotes.filter(
    (n) => n.type === 'star_power' || (spec.keepSolo && n.type === 'solo')
  );
  const playable = expertNotes
    .filter((n) => n.type !== 'star_power' && n.type !== 'solo')
    .sort((a, b) => a.tick - b.tick || a.lane - b.lane);

  // Group simultaneous notes by tick so chords are reduced consistently as a unit
  const byTick = new Map<number, Note[]>();
  for (const n of playable) {
    const list = byTick.get(n.tick) || [];
    list.push(n);
    byTick.set(n.tick, list);
  }

  const reduced: Note[] = [];
  let lastKeptTick = -99999;

  for (const phrase of phrases) {
    reduced.push({
      ...phrase,
      id: `red-${spec.difficulty}-ph-${phrase.tick}-${phrase.type}`,
      difficulty: spec.difficulty,
    });
  }

  const sortedTicks = Array.from(byTick.keys()).sort((a, b) => a - b);
  for (const tick of sortedTicks) {
    if (tick - lastKeptTick < spec.minGapTicks) continue;

    const group = byTick.get(tick) || [];
    const isDownbeat = tick % Math.max(1, ticksPerBeat * 4) === 0;
    const allowChordHere =
      spec.maxChordSize > 1 && (!spec.downbeatChordsOnly || isDownbeat || group.length >= 2 && spec.difficulty === 'hard');

    const picked = group.slice(0, allowChordHere ? spec.maxChordSize : 1);
    const usedLanes = new Set<number>();

    for (const orig of picked) {
      let lane = orig.lane;
      let type = orig.type;

      if (lane === 7) {
        if (spec.stripOpen) {
          lane = 0;
          type = 'strum';
        }
      } else if (instrument === 'drums') {
        if (lane > spec.maxLane) {
          lane = spec.maxLane;
        }
        if (lane === 0) {
          type = 'kick_pedal';
        } else if (lane === 1 && type === 'cymbal') {
          type = 'strum';
        }
      } else {
        if (lane > spec.maxLane) {
          lane = spec.maxLane;
        }
        if (spec.stripHopo && (type === 'hopo' || type === 'tap')) {
          type = 'strum';
        } else if (spec.stripTap && type === 'tap') {
          type = 'hopo';
        }
      }

      if (usedLanes.has(lane)) continue;
      usedLanes.add(lane);

      reduced.push({
        ...orig,
        id: `red-${spec.difficulty}-${tick}-${lane}`,
        lane,
        difficulty: spec.difficulty,
        type,
      });
    }

    if (usedLanes.size > 0) {
      lastKeptTick = tick;
    }
  }

  return reduced;
}

/**
 * Generates Hard, Medium, and Easy charts from the instrument's Expert track,
 * replacing lower difficulties of `instrument` while leaving Expert and other instruments intact.
 */
export function generateLowerDifficulties(
  allNotes: Note[],
  instrument: Note['instrument'],
  ticksPerBeat: number = 192
): Note[] {
  if (instrument === 'vocals') return allNotes;

  const expertNotes = allNotes
    .filter((n) => n.instrument === instrument && n.difficulty === 'expert')
    .sort((a, b) => a.tick - b.tick || a.lane - b.lane);

  if (expertNotes.length === 0) return allNotes;

  const preserved = allNotes.filter(
    (n) => !(n.instrument === instrument && n.difficulty !== 'expert')
  );

  const specs: ReductionSpec[] = [
    {
      difficulty: 'hard',
      maxLane: 4,
      minGapTicks: Math.max(24, Math.round(ticksPerBeat * 0.5)),
      maxChordSize: 2,
      downbeatChordsOnly: false,
      stripTap: true,
      stripHopo: false,
      stripOpen: false,
      keepSolo: true,
    },
    {
      difficulty: 'medium',
      maxLane: 3,
      minGapTicks: Math.max(48, Math.round(ticksPerBeat)),
      maxChordSize: 2,
      downbeatChordsOnly: true,
      stripTap: true,
      stripHopo: true,
      stripOpen: true,
      keepSolo: false,
    },
    {
      difficulty: 'easy',
      maxLane: 2,
      minGapTicks: Math.max(96, Math.round(ticksPerBeat * 1.5)),
      maxChordSize: 1,
      downbeatChordsOnly: true,
      stripTap: true,
      stripHopo: true,
      stripOpen: true,
      keepSolo: false,
    },
  ];

  const generated = specs.flatMap((spec) =>
    reduceDifficultyTrack(expertNotes, instrument, spec, ticksPerBeat)
  );

  return deduplicateAndSortNotes([...preserved, ...generated]);
}
