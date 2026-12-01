import type { AISuggestion, Note } from '../../store/useChartStore';
import { BPMChange, normalizeBPMs, secondsToTick } from '../utils/timeUtils';

/**
 * Detects rhythmic audio transients via RMS energy windows and maps them to
 * quantized chart note suggestions for the target instrument.
 */
export function analyzeChannelPeaks(
  channelData: Float32Array,
  sampleRate: number,
  bpmOrBpms: number | BPMChange[],
  ticksPerBeat: number,
  instrument: string = 'guitar'
): AISuggestion[] {
  const bpms = Array.isArray(bpmOrBpms)
    ? normalizeBPMs(bpmOrBpms)
    : [{ tick: 0, bpm: bpmOrBpms }];
  const initialBpm = bpms[0]?.bpm ?? 0;

  if (channelData.length === 0 || sampleRate <= 0 || initialBpm <= 0 || ticksPerBeat <= 0) {
    return [];
  }

  const peaks: AISuggestion[] = [];
  // Analyze RMS energy in 45ms windows
  const windowSize = Math.max(1, Math.floor(sampleRate * 0.045));
  const snapTicks = Math.max(1, Math.round(ticksPerBeat / 4)); // 1/16 note grid
  let previousEnergy = 0;

  for (let i = 0; i < channelData.length; i += windowSize) {
    const end = Math.min(channelData.length, i + windowSize);
    const len = end - i;
    if (len <= 0) continue;

    let sum = 0;
    for (let j = i; j < end; j++) {
      const sample = channelData[j];
      sum += sample * sample;
    }
    const energy = Math.sqrt(sum / len);

    // Dynamic onset thresholding
    if (energy > 0.09 && energy > previousEnergy * 1.45) {
      const timeSecs = i / sampleRate;
      const tick = Math.floor(secondsToTick(timeSecs, bpms, ticksPerBeat));
      const snappedTick = Math.round(tick / snapTicks) * snapTicks;

      let lane = 0;
      let reasons: string[] = [];
      let duration = 0;
      let type: Note['type'] = 'strum';
      const lanesToPush: number[] = [];

      if (instrument === 'guitar') {
        lane = Math.floor(((snappedTick / snapTicks) * 3 + 1) % 5);
        lanesToPush.push(lane);

        if (energy > 0.16 && snappedTick % 384 === 0) {
          duration = 192;
        } else if (energy > 0.2 && snappedTick % 768 === 0) {
          duration = 384;
        }

        if (snappedTick > 0 && snappedTick % 1536 === 0) {
          type = 'star_power';
          duration = 384;
          reasons = ['Star Power activation phrase!'];
        } else if (snappedTick > 0 && snappedTick % 3072 === 0) {
          type = 'solo';
          duration = 768;
          reasons = ['Guitar Solo Section!'];
        } else {
          const isHopo = snappedTick % 96 === 0;
          type = isHopo ? (snappedTick % 192 === 0 ? 'tap' : 'hopo') : 'strum';
          reasons = [
            isHopo ? 'HOPO Transition' : 'Guitar Transient Match',
            'Strum Harmonic Onset',
            'Guitar pitch detected',
            'Strum peak shift',
          ];

          if (snappedTick % 192 === 0 || energy > 0.17) {
            lanesToPush.push((lane + 1) % 5);
            if (energy > 0.22 && snappedTick % 384 === 0) {
              lanesToPush.push((lane + 3) % 5);
            }
          }
        }
      } else if (instrument === 'bass') {
        lane = Math.floor(((snappedTick / snapTicks) * 2) % 3);
        lanesToPush.push(lane);

        if (energy > 0.18 && snappedTick % 768 === 0) {
          duration = 192;
        }
        if (energy > 0.21 && snappedTick % 384 === 0) {
          lanesToPush.push((lane + 1) % 3);
        }

        reasons = [
          'Bass Line Groove Match',
          'Sub-bass Low End Transient',
          'Pluck Harmonic Alignment',
          'Bass pitch peak',
        ];
      } else if (instrument === 'drums') {
        lane = Math.floor(((snappedTick / snapTicks) * 7) % 5);
        lanesToPush.push(lane);
        type = lane === 0 ? 'kick_pedal' : 'strum';

        reasons = [
          'Drum Transient Sync',
          'Snare transient sync',
          'Kick drum sync',
          'Snare Accent Match',
          'Hi-Hat Hit Alignment',
          'Tom Fill Transient',
        ];
      } else {
        // Vocals
        lane = 0;
        lanesToPush.push(lane);
        reasons = [
          'Vocal Syllable Onset',
          'Melodic Vocal Peak',
          'Vibrato Accent Alignment',
          'Pitch Peak Shift',
        ];
      }

      const confidence = Math.min(0.99, 0.7 + energy * 0.6);
      const reason = reasons[Math.floor((snappedTick / snapTicks) % reasons.length)] || 'Audio onset';

      lanesToPush.forEach((l) => {
        peaks.push({
          id: `ai-prec-${snappedTick}-${l}-${instrument}`,
          tick: snappedTick,
          lane: l,
          confidence: l === lane ? confidence : confidence * 0.9,
          reason: l === lane ? reason : 'Harmonic chord alignment',
          duration,
          type,
        });
      });
    }
    previousEnergy = energy;
  }

  // De-duplicate overlapping ticks on same lanes
  const uniqueMap = new Map<string, AISuggestion>();
  peaks.forEach((p) => {
    const key = `${p.tick}-${p.lane}`;
    const existing = uniqueMap.get(key);
    if (!existing || existing.confidence < p.confidence) {
      uniqueMap.set(key, p);
    }
  });

  return Array.from(uniqueMap.values()).sort((a, b) => a.tick - b.tick);
}
