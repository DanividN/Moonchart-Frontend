import { parseMidi, writeMidi, MidiEvent } from 'midi-file';
import type { Note } from '../../store/useChartStore';
import type { ChartMetadata, ChartSection } from '../chartExporter';
import type { ParsedChartData } from '../chartImporter';
import { BPMChange, TimeSignatureChange, normalizeBPMs, normalizeTimeSignatures } from '../utils/timeUtils';

const TARGET_RESOLUTION = 192;
const SUSTAIN_MIN_TICKS = 48; // <= 1/16 beat at 192 TPB are treated as tap/strum gems without sustain tails

const DIFF_BASES: Array<{ difficulty: Note['difficulty']; base: number }> = [
  { difficulty: 'easy', base: 60 },
  { difficulty: 'medium', base: 72 },
  { difficulty: 'hard', base: 84 },
  { difficulty: 'expert', base: 96 },
];

function resolveInstrumentTrack(rawName: string): 'guitar' | 'bass' | 'drums' | 'vocals' | null {
  const upper = rawName.trim().toUpperCase();
  if (upper === 'PART GUITAR' || upper === 'T1 GEMS') return 'guitar';
  if (upper === 'PART BASS') return 'bass';
  if (upper === 'PART DRUMS') return 'drums';
  if (upper === 'PART VOCALS') return 'vocals';
  return null;
}

function formatMidiSectionName(rawText: string): string | null {
  const trimmed = rawText.trim();
  const bracketed = trimmed.match(/^\[(?:section|prc)[\s_]+(.+)\]$/i);
  if (bracketed) {
    return bracketed[1]
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const plainSection = trimmed.match(/^section\s+(.+)$/i);
  if (plainSection) {
    return plainSection[1].trim();
  }
  return null;
}

function isRangeActive(tick: number, ranges: Array<[number, number]>): boolean {
  return ranges.some(([start, end]) => tick >= start && tick < end);
}

/**
 * Parses a standard Clone Hero / Rock Band `.mid` binary buffer into MoonCharts editor state,
 * scaling any MIDI division (e.g. 480 TPB) cleanly onto the canonical 192 TPB grid.
 */
export function parseMidiFile(
  bytes: Uint8Array,
  fallbackMeta?: Partial<ChartMetadata>
): ParsedChartData {
  const midi = parseMidi(bytes);
  const sourceTpb = midi.header.ticksPerBeat && midi.header.ticksPerBeat > 0 ? midi.header.ticksPerBeat : TARGET_RESOLUTION;
  const scaleTick = (rawTick: number): number =>
    sourceTpb === TARGET_RESOLUTION ? Math.round(rawTick) : Math.round((rawTick * TARGET_RESOLUTION) / sourceTpb);

  const bpms: BPMChange[] = [];
  const timeSignatures: TimeSignatureChange[] = [];
  const sections: ChartSection[] = [];
  const notes: Note[] = [];
  const vocalLyricsForText: string[] = [];

  const harmonyTracks = midi.tracks.filter(track => track.some(event =>
    event.type === 'trackName' && /^(?:PART )?HARM[123]$/i.test(event.text?.trim() ?? '')
  ));
  let harmonyMidi: string | undefined;
  if (harmonyTracks.length) {
    const packed = writeMidi({ header: { ...midi.header, numTracks: harmonyTracks.length }, tracks: harmonyTracks });
    // Carry the original time division and every harmony event through JSON project saves.
    let binary = '';
    for (const byte of packed) binary += String.fromCharCode(byte);
    harmonyMidi = btoa(binary);
  }

  let trackIndexName: string | undefined;
  let noteSeq = 0;
  const nextId = (prefix: string) => `mid-${prefix}-${++noteSeq}`;

  midi.tracks.forEach((track, trackIdx) => {
    let absTick = 0;
    let trackName = '';

    // Active noteOn start ticks by noteNumber -> stack of start ticks
    const activeStarts = new Map<number, number[]>();
    const finishedSpans = new Map<number, Array<[number, number]>>();
    const trackTextEvents: Array<{ tick: number; text: string; isLyric: boolean }> = [];

    for (const ev of track as MidiEvent[]) {
      absTick += ev.deltaTime || 0;

      if (ev.type === 'trackName' && 'text' in ev && typeof ev.text === 'string') {
        trackName = ev.text.trim();
        if (trackIdx === 0 && !trackIndexName && trackName && trackName.toLowerCase() !== 'notes') {
          trackIndexName = trackName;
        }
      } else if (ev.type === 'setTempo' && typeof ev.microsecondsPerBeat === 'number' && ev.microsecondsPerBeat > 0) {
        const bpmVal = Math.round((60_000_000 / ev.microsecondsPerBeat) * 1000) / 1000;
        bpms.push({ tick: scaleTick(absTick), bpm: bpmVal });
      } else if (
        ev.type === 'timeSignature' &&
        typeof ev.numerator === 'number' &&
        typeof ev.denominator === 'number'
      ) {
        timeSignatures.push({
          tick: scaleTick(absTick),
          numerator: ev.numerator,
          denominator: ev.denominator,
        });
      } else if ((ev.type === 'text' || ev.type === 'lyrics') && 'text' in ev && typeof ev.text === 'string') {
        trackTextEvents.push({
          tick: scaleTick(absTick),
          text: ev.text,
          isLyric: ev.type === 'lyrics',
        });
      } else if (ev.type === 'noteOn' && typeof ev.noteNumber === 'number' && typeof ev.velocity === 'number') {
        if (ev.velocity > 0) {
          const stack = activeStarts.get(ev.noteNumber) || [];
          stack.push(scaleTick(absTick));
          activeStarts.set(ev.noteNumber, stack);
        } else {
          const stack = activeStarts.get(ev.noteNumber);
          if (stack && stack.length > 0) {
            const start = stack.shift()!;
            const end = Math.max(start, scaleTick(absTick));
            const list = finishedSpans.get(ev.noteNumber) || [];
            list.push([start, end]);
            finishedSpans.set(ev.noteNumber, list);
          }
        }
      } else if (ev.type === 'noteOff' && typeof ev.noteNumber === 'number') {
        const stack = activeStarts.get(ev.noteNumber);
        if (stack && stack.length > 0) {
          const start = stack.shift()!;
          const end = Math.max(start, scaleTick(absTick));
          const list = finishedSpans.get(ev.noteNumber) || [];
          list.push([start, end]);
          finishedSpans.set(ev.noteNumber, list);
        }
      }
    }

    // Extract section markers from EVENTS or tempo track
    if (trackName.toUpperCase() === 'EVENTS' || trackIdx === 0) {
      for (const txt of trackTextEvents) {
        const sectionName = formatMidiSectionName(txt.text);
        if (sectionName) {
          sections.push({ tick: txt.tick, name: sectionName });
        }
      }
    }

    const instrument = resolveInstrumentTrack(trackName);
    if (!instrument) return;

    if (instrument === 'vocals') {
      const phraseNoteSpans = finishedSpans.get(105) || [];
      const explicitStarts = new Set(
        trackTextEvents.filter((t) => t.text.trim().toLowerCase() === '[phrase_start]').map((t) => t.tick)
      );
      const explicitEnds = new Set(
        trackTextEvents.filter((t) => t.text.trim().toLowerCase() === '[phrase_end]').map((t) => t.tick)
      );

      // Collect pitched vocal note intervals (MIDI 36..84)
      const vocalPitchSpans: Array<{ tick: number; duration: number; pitch: number }> = [];
      for (const [pitch, spans] of finishedSpans.entries()) {
        if (pitch >= 36 && pitch <= 84) {
          for (const [start, end] of spans) {
            vocalPitchSpans.push({ tick: start, duration: Math.max(1, end - start), pitch });
          }
        }
      }
      vocalPitchSpans.sort((a, b) => a.tick - b.tick);

      const cleanLyrics = trackTextEvents
        .filter((t) => {
          const trimmed = t.text.trim();
          if (!trimmed) return false;
          if (trimmed.startsWith('[') && trimmed.endsWith(']')) return false;
          return true;
        })
        .sort((a, b) => a.tick - b.tick);

      const usedSpanIdx = new Set<number>();
      const builtVocals: Note[] = [];

      cleanLyrics.forEach((lyr) => {
        const cleanWord = lyr.text.trim();
        let matchedDuration = 48;
        let bestIdx = -1;
        let bestDiff = Infinity;

        vocalPitchSpans.forEach((sp, idx) => {
          if (usedSpanIdx.has(idx)) return;
          const diff = Math.abs(sp.tick - lyr.tick);
          if (diff <= 16 && diff < bestDiff) {
            bestDiff = diff;
            bestIdx = idx;
          }
        });

        if (bestIdx !== -1) {
          usedSpanIdx.add(bestIdx);
          matchedDuration = vocalPitchSpans[bestIdx].duration;
        }

        builtVocals.push({
          id: nextId('voc'),
          tick: bestIdx === -1 ? lyr.tick : vocalPitchSpans[bestIdx].tick,
          vocalPitch: bestIdx === -1 ? null : vocalPitchSpans[bestIdx].pitch,
          lane: 0,
          duration: matchedDuration,
          difficulty: 'expert',
          instrument: 'vocals',
          lyric: cleanWord,
          phraseStart: explicitStarts.has(lyr.tick),
          phraseEnd: false,
        });
        vocalLyricsForText.push(cleanWord.replace(/^[+#^]+|[+#^=]+$/g, ''));
      });

      vocalPitchSpans.forEach((span, idx) => {
        if (!usedSpanIdx.has(idx)) builtVocals.push({
          id: nextId('voc'), tick: span.tick, duration: span.duration, vocalPitch: span.pitch,
          lane: 0, instrument: 'vocals', difficulty: 'expert',
        });
      });
      builtVocals.sort((a, b) => a.tick - b.tick);
      // Apply Rock Band MIDI note 105 phrase boundaries cleanly
      for (const [pStart, pEnd] of phraseNoteSpans) {
        const inside = builtVocals.filter((n) => n.tick >= pStart && n.tick < pEnd);
        if (inside.length > 0) {
          inside[0].phraseStart = true;
          inside[inside.length - 1].phraseEnd = true;
        }
      }
      if (explicitEnds.size > 0 && builtVocals.length > 0) {
        for (const endTick of explicitEnds) {
          const before = builtVocals.filter((n) => n.tick <= endTick).pop();
          if (before) before.phraseEnd = true;
        }
      }

      notes.push(...builtVocals);
      return;
    }

    // Guitar, Bass, Drums
    const starPowerSpans = finishedSpans.get(116) || [];
    const soloSpans = finishedSpans.get(103) || [];
    const tapSpans = finishedSpans.get(104) || [];
    const tomSpans: Record<number, Array<[number, number]>> = {
      2: finishedSpans.get(110) || [],
      3: finishedSpans.get(111) || [],
      4: finishedSpans.get(112) || [],
    };

    const activeDifficulties = new Set<Note['difficulty']>();

    for (const { difficulty, base } of DIFF_BASES) {
      const hopoSpans = finishedSpans.get(base + 5) || [];
      const strumSpans = finishedSpans.get(base + 6) || [];

      for (let lane = 0; lane <= 4; lane++) {
        const spans = finishedSpans.get(base + lane) || [];
        if (spans.length === 0) continue;
        activeDifficulties.add(difficulty);

        for (const [start, end] of spans) {
          const rawDur = Math.max(0, end - start);
          const duration = instrument === 'drums' ? 0 : rawDur > SUSTAIN_MIN_TICKS ? rawDur : 0;

          let type: Note['type'] = 'strum';
          if (instrument === 'drums') {
            if (lane === 0) {
              type = 'kick_pedal';
            } else if (lane >= 2 && lane <= 4) {
              type = isRangeActive(start, tomSpans[lane]) ? 'strum' : 'cymbal';
            }
          } else {
            if (isRangeActive(start, tapSpans)) {
              type = 'tap';
            } else if (isRangeActive(start, hopoSpans)) {
              type = 'hopo';
            } else if (isRangeActive(start, strumSpans)) {
              type = 'strum';
            }
          }

          notes.push({
            id: nextId(instrument),
            tick: start,
            lane,
            duration,
            difficulty,
            instrument,
            type,
          });
        }
      }
    }

    const phraseTargets = activeDifficulties.size > 0 ? Array.from(activeDifficulties) : (['expert'] as Note['difficulty'][]);
    for (const diff of phraseTargets) {
      for (const [start, end] of starPowerSpans) {
        notes.push({
          id: nextId(`${instrument}-sp`),
          tick: start,
          lane: 0,
          duration: Math.max(24, end - start),
          difficulty: diff,
          instrument,
          type: 'star_power',
        });
      }
      for (const [start, end] of soloSpans) {
        notes.push({
          id: nextId(`${instrument}-solo`),
          tick: start,
          lane: 0,
          duration: Math.max(24, end - start),
          difficulty: diff,
          instrument,
          type: 'solo',
        });
      }
    }
  });

  const normalizedBpms = normalizeBPMs(bpms);
  const normalizedTs = normalizeTimeSignatures(timeSignatures);
  sections.sort((a, b) => a.tick - b.tick);
  notes.sort((a, b) => a.tick - b.tick || a.lane - b.lane);

  return {
    notes,
    harmonyMidi,
    harmonyNames: harmonyTracks.map(track => track.find(event => event.type === 'trackName')?.text ?? ''),
    bpm: normalizedBpms[0]?.bpm || 120,
    bpms: normalizedBpms,
    timeSignatures: normalizedTs,
    sections,
    ticksPerBeat: TARGET_RESOLUTION,
    metadata: {
      name: fallbackMeta?.name || trackIndexName || 'Canción Importada (MIDI)',
      artist: fallbackMeta?.artist || 'Artista Desconocido',
      album: fallbackMeta?.album || '',
      charter: fallbackMeta?.charter || '',
      year: fallbackMeta?.year || '',
      genre: fallbackMeta?.genre || 'Rock',
      offset: fallbackMeta?.offset ?? 0,
      diff_guitar: fallbackMeta?.diff_guitar,
      diff_bass: fallbackMeta?.diff_bass,
      diff_drums: fallbackMeta?.diff_drums,
      diff_vocals: fallbackMeta?.diff_vocals,
      diff_band: fallbackMeta?.diff_band,
    },
    lyricsText: vocalLyricsForText.join(' ').replace(/\s+/g, ' ').trim(),
  };
}
