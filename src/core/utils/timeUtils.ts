export interface BPMChange {
  tick: number;
  bpm: number;
}

export interface TimeSignatureChange {
  tick: number;
  numerator: number;
  denominator: number;
}

/**
 * Ensures the BPM array is sorted by tick and has a valid starting BPM at tick 0.
 */
export const normalizeBPMs = (bpms: BPMChange[]): BPMChange[] => {
  if (!bpms || bpms.length === 0) {
    return [{ tick: 0, bpm: 120 }];
  }
  const sorted = [...bpms].sort((a, b) => a.tick - b.tick);
  if (sorted[0].tick > 0) {
    sorted.unshift({ tick: 0, bpm: 120 });
  }
  return sorted;
};

/**
 * Calculates the exact time in seconds for a given tick, accounting for tempo map (variable BPMs).
 */
export const tickToSeconds = (targetTick: number, bpms: BPMChange[], ticksPerBeat: number): number => {
  if (targetTick <= 0) return 0;
  
  const normalizedBpms = normalizeBPMs(bpms);
  let totalSeconds = 0;
  let currentTick = 0;
  let currentBPM = normalizedBpms[0].bpm;

  for (let i = 1; i < normalizedBpms.length; i++) {
    const nextChange = normalizedBpms[i];
    if (targetTick <= nextChange.tick) {
      // Target tick is before the next BPM change
      break;
    }
    
    // Calculate time spent in this BPM segment
    const deltaTicks = nextChange.tick - currentTick;
    totalSeconds += deltaTicks * (60 / (currentBPM * ticksPerBeat));
    
    currentTick = nextChange.tick;
    currentBPM = nextChange.bpm;
  }

  // Calculate remaining time after the last processed BPM change
  const remainingTicks = targetTick - currentTick;
  if (remainingTicks > 0) {
    totalSeconds += remainingTicks * (60 / (currentBPM * ticksPerBeat));
  }

  return totalSeconds;
};

/**
 * Calculates the exact tick for a given time in seconds, accounting for tempo map (variable BPMs).
 */
export const secondsToTick = (targetSeconds: number, bpms: BPMChange[], ticksPerBeat: number): number => {
  if (targetSeconds <= 0) return 0;

  const normalizedBpms = normalizeBPMs(bpms);
  let currentSeconds = 0;
  let currentTick = 0;
  let currentBPM = normalizedBpms[0].bpm;

  for (let i = 1; i < normalizedBpms.length; i++) {
    const nextChange = normalizedBpms[i];
    const deltaTicks = nextChange.tick - currentTick;
    const segmentSeconds = deltaTicks * (60 / (currentBPM * ticksPerBeat));

    if (currentSeconds + segmentSeconds >= targetSeconds) {
      // Target time falls within this BPM segment
      break;
    }

    currentSeconds += segmentSeconds;
    currentTick = nextChange.tick;
    currentBPM = nextChange.bpm;
  }

  // Calculate remaining ticks after the last processed BPM change
  const remainingSeconds = targetSeconds - currentSeconds;
  if (remainingSeconds > 0) {
    const ticksInRemainingSeconds = remainingSeconds / (60 / (currentBPM * ticksPerBeat));
    currentTick += ticksInRemainingSeconds;
  }

  return currentTick;
};

/**
 * Gets the active BPM at a specific tick.
 */
export const getBPMAtTick = (tick: number, bpms: BPMChange[]): number => {
  const normalizedBpms = normalizeBPMs(bpms);
  let activeBPM = normalizedBpms[0].bpm;
  for (let i = 1; i < normalizedBpms.length; i++) {
    if (tick >= normalizedBpms[i].tick) {
      activeBPM = normalizedBpms[i].bpm;
    } else {
      break;
    }
  }
  return activeBPM;
};

const VALID_DENOMINATORS = [2, 4, 8, 16] as const;

/**
 * Clamps denominator to a supported power-of-two note value (2, 4, 8, 16).
 */
export const normalizeTSDenominator = (denom: number): number => {
  if (!Number.isFinite(denom) || denom <= 0) return 4;
  let closest: number = 4;
  let bestDiff = Infinity;
  for (const candidate of VALID_DENOMINATORS) {
    const diff = Math.abs(candidate - denom);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = candidate;
    }
  }
  return closest;
};

/**
 * Ensures the Time Signature list is sorted by tick, deduplicated, and starts at tick 0 (default 4/4).
 */
export const normalizeTimeSignatures = (
  signatures?: TimeSignatureChange[]
): TimeSignatureChange[] => {
  if (!signatures || signatures.length === 0) {
    return [{ tick: 0, numerator: 4, denominator: 4 }];
  }

  const byTick = new Map<number, TimeSignatureChange>();
  for (const sig of signatures) {
    const safeTick = Math.max(0, Math.round(sig.tick));
    const safeNum = Number.isFinite(sig.numerator)
      ? Math.max(1, Math.min(32, Math.round(sig.numerator)))
      : 4;
    const safeDenom = normalizeTSDenominator(sig.denominator);
    byTick.set(safeTick, { tick: safeTick, numerator: safeNum, denominator: safeDenom });
  }

  if (!byTick.has(0)) {
    byTick.set(0, { tick: 0, numerator: 4, denominator: 4 });
  }

  return Array.from(byTick.values()).sort((a, b) => a.tick - b.tick);
};

/**
 * Returns the active Time Signature at `tick`.
 */
export const getTimeSignatureAtTick = (
  tick: number,
  signatures?: TimeSignatureChange[]
): TimeSignatureChange => {
  const normalized = normalizeTimeSignatures(signatures);
  let active = normalized[0];
  for (let i = 1; i < normalized.length; i++) {
    if (tick >= normalized[i].tick) {
      active = normalized[i];
    } else {
      break;
    }
  }
  return active;
};

/**
 * Computes ticks per beat unit and full measure length in ticks for a given time signature.
 */
export const getMeasureStepTicks = (
  ts: Pick<TimeSignatureChange, 'numerator' | 'denominator'>,
  ticksPerBeat: number
): { beatTicks: number; measureTicks: number } => {
  const beatTicks = Math.max(1, Math.round(ticksPerBeat * (4 / normalizeTSDenominator(ts.denominator))));
  const measureTicks = Math.max(beatTicks, Math.round(beatTicks * Math.max(1, ts.numerator)));
  return { beatTicks, measureTicks };
};

export interface MeasureTickLine {
  tick: number;
  measureNumber: number;
  isMeasure: boolean;
  isBeat: boolean;
  ts: TimeSignatureChange;
}

/**
 * Generates visible measure and beat lines within `[startTick, endTick]` across dynamic time signatures.
 */
export const getGridLinesInRange = (params: {
  startTick: number;
  endTick: number;
  ticksPerBeat: number;
  quantization: number;
  timeSignatures?: TimeSignatureChange[];
}): MeasureTickLine[] => {
  const { startTick, endTick, ticksPerBeat, quantization, timeSignatures } = params;
  if (endTick < 0 || endTick < startTick) return [];

  const normalizedTS = normalizeTimeSignatures(timeSignatures);
  const subStep = Math.max(1, ticksPerBeat / Math.max(1, quantization / 4));
  const lines: MeasureTickLine[] = [];

  let measureIndex = 1;
  for (let s = 0; s < normalizedTS.length; s++) {
    const segTS = normalizedTS[s];
    const segStart = segTS.tick;
    const segEnd = s < normalizedTS.length - 1 ? normalizedTS[s + 1].tick : endTick + subStep;
    const { beatTicks, measureTicks } = getMeasureStepTicks(segTS, ticksPerBeat);

    const clampedStart = Math.max(segStart, startTick);
    const clampedEnd = Math.min(endTick, segEnd - 0.001);

    if (clampedEnd >= clampedStart) {
      const firstSubOffset = Math.floor((clampedStart - segStart) / subStep) * subStep;
      for (let rel = Math.max(0, firstSubOffset); segStart + rel <= clampedEnd; rel += subStep) {
        const tick = Math.round(segStart + rel);
        const relRounded = tick - segStart;
        const isMeasure = relRounded % measureTicks === 0;
        const isBeat = relRounded % beatTicks === 0;
        const measureNumber = measureIndex + Math.floor(relRounded / measureTicks);

        lines.push({
          tick,
          measureNumber,
          isMeasure,
          isBeat,
          ts: segTS,
        });
      }
    }

    if (s < normalizedTS.length - 1) {
      const span = Math.max(0, normalizedTS[s + 1].tick - segStart);
      measureIndex += Math.max(1, Math.ceil(span / measureTicks));
    }
  }

  return lines;
};

/**
 * Computes measure lines over `[0, endTick]` for minimap markers across variable time signatures.
 */
export const getMeasureMarkersUpTo = (
  endTick: number,
  ticksPerBeat: number,
  timeSignatures?: TimeSignatureChange[],
  everyNMeasures: number = 10
): Array<{ tick: number; measureNumber: number }> => {
  const normalizedTS = normalizeTimeSignatures(timeSignatures);
  const markers: Array<{ tick: number; measureNumber: number }> = [];
  let measureNumber = 1;

  for (let s = 0; s < normalizedTS.length; s++) {
    const segTS = normalizedTS[s];
    const segStart = segTS.tick;
    const segEnd = s < normalizedTS.length - 1 ? normalizedTS[s + 1].tick : endTick;
    const { measureTicks } = getMeasureStepTicks(segTS, ticksPerBeat);

    for (let t = segStart; t <= segEnd; t += measureTicks) {
      if ((measureNumber - 1) % everyNMeasures === 0) {
        markers.push({ tick: t, measureNumber });
      }
      measureNumber++;
    }
  }

  return markers;
};

/**
 * Returns beat ticks crossed in `(prevTick, nextTick]` along with whether each beat starts a measure.
 */
export const getCrossedBeatsInInterval = (
  prevTick: number,
  nextTick: number,
  ticksPerBeat: number,
  timeSignatures?: TimeSignatureChange[]
): Array<{ tick: number; isDownbeat: boolean }> => {
  if (nextTick <= prevTick) return [];
  const normalizedTS = normalizeTimeSignatures(timeSignatures);
  const events: Array<{ tick: number; isDownbeat: boolean }> = [];

  for (let s = 0; s < normalizedTS.length; s++) {
    const segTS = normalizedTS[s];
    const segStart = segTS.tick;
    const segEnd = s < normalizedTS.length - 1 ? normalizedTS[s + 1].tick : nextTick + 1;

    if (nextTick < segStart || prevTick >= segEnd) continue;

    const { beatTicks, measureTicks } = getMeasureStepTicks(segTS, ticksPerBeat);
    const searchFrom = Math.max(segStart, Math.floor(Math.max(0, prevTick - segStart) / beatTicks) * beatTicks + segStart);
    const searchUntil = Math.min(nextTick, segEnd - 0.001);

    for (let t = searchFrom; t <= searchUntil; t += beatTicks) {
      if (t > prevTick && t <= nextTick) {
        const rel = t - segStart;
        events.push({
          tick: t,
          isDownbeat: rel % measureTicks === 0,
        });
      }
    }
  }

  return events;
};

/**
 * Computes BPM from recent tap timestamps (ms), ignoring pauses > 2.5s.
 */
export const computeTapTempoBpm = (timestampsMs: number[]): number | null => {
  if (timestampsMs.length < 2) return null;

  // Keep only the contiguous recent tap burst (reset on >2.5s pause)
  const burst: number[] = [timestampsMs[timestampsMs.length - 1]];
  for (let i = timestampsMs.length - 2; i >= 0 && burst.length < 10; i--) {
    if (burst[0] - timestampsMs[i] > 2500) break;
    burst.unshift(timestampsMs[i]);
  }
  if (burst.length < 2) return null;

  const intervals: number[] = [];
  for (let i = 1; i < burst.length; i++) {
    const dt = burst[i] - burst[i - 1];
    if (dt >= 150 && dt <= 2500) {
      intervals.push(dt);
    }
  }
  if (intervals.length === 0) return null;

  intervals.sort((a, b) => a - b);
  const mid = Math.floor(intervals.length / 2);
  const medianMs =
    intervals.length % 2 === 0
      ? (intervals[mid - 1] + intervals[mid]) / 2
      : intervals[mid];
  if (medianMs <= 0) return null;

  const rawBpm = 60000 / medianMs;
  const clamped = Math.max(20, Math.min(400, Math.round(rawBpm * 10) / 10));
  return clamped;
};
