import type { ChartMetadata, ChartSection } from './chartExporter';
import type { Note } from '../store/useChartStore';
import {
  BPMChange,
  TimeSignatureChange,
  normalizeBPMs,
  normalizeTimeSignatures,
} from './utils/timeUtils';

export interface ParsedChartData {
  harmonyMidi?: string;
  harmonyNames?: string[];
  notes: Note[];
  bpm: number;
  bpms?: BPMChange[];
  timeSignatures?: TimeSignatureChange[];
  sections?: ChartSection[];
  ticksPerBeat: number;
  metadata: Partial<ChartMetadata>;
  lyricsText: string;
}

type Difficulty = Note['difficulty'];
type Instrument = Note['instrument'];

const TRACK_HEADER_MAP: Record<string, { difficulty: Difficulty; instrument: Instrument }> = {
  EasySingle: { difficulty: 'easy', instrument: 'guitar' },
  MediumSingle: { difficulty: 'medium', instrument: 'guitar' },
  HardSingle: { difficulty: 'hard', instrument: 'guitar' },
  ExpertSingle: { difficulty: 'expert', instrument: 'guitar' },
  EasyDoubleBass: { difficulty: 'easy', instrument: 'bass' },
  MediumDoubleBass: { difficulty: 'medium', instrument: 'bass' },
  HardDoubleBass: { difficulty: 'hard', instrument: 'bass' },
  ExpertDoubleBass: { difficulty: 'expert', instrument: 'bass' },
  EasyDrums: { difficulty: 'easy', instrument: 'drums' },
  MediumDrums: { difficulty: 'medium', instrument: 'drums' },
  HardDrums: { difficulty: 'hard', instrument: 'drums' },
  ExpertDrums: { difficulty: 'expert', instrument: 'drums' },
};

function stripQuotes(val: string): string {
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parses a Clone Hero / Moonscraper `.chart` text file into notes, BPM, resolution, metadata, and lyrics.
 */
export function parseChartFile(content: string): ParsedChartData {
  const lines = content.split(/\r?\n/);
  let currentSection = '';
  let bpm = 120;
  const bpms: BPMChange[] = [];
  const timeSignatures: TimeSignatureChange[] = [];
  let ticksPerBeat = 192;
  const metadata: Partial<ChartMetadata> = {};
  const notes: Note[] = [];
  const lyricWords: string[] = [];
  const sections: ChartSection[] = [];

  // Track-level pending flags (N 5 0 = hopo, N 6 0 = tap, N 66/67/68 0 = Pro Drums cymbals)
  let currentTrackNotes: Note[] = [];
  let hopoTicks = new Set<number>();
  let tapTicks = new Set<number>();
  let cymbalMarkers = new Map<number, Set<number>>();
  let vocalPhrasePendingStart = false;
  let idCounter = 0;

  const nextId = (prefix: string) => `${prefix}-${++idCounter}`;

  const flushTrack = () => {
    if (currentTrackNotes.length === 0) {
      hopoTicks = new Set();
      tapTicks = new Set();
      cymbalMarkers = new Map();
      return;
    }

    for (const note of currentTrackNotes) {
      if (note.type !== 'star_power' && note.type !== 'solo' && note.type !== 'kick_pedal') {
        if (note.instrument === 'drums') {
          if (cymbalMarkers.get(note.tick)?.has(note.lane)) {
            note.type = 'cymbal';
          }
        } else if (tapTicks.has(note.tick)) {
          note.type = 'tap';
        } else if (hopoTicks.has(note.tick)) {
          note.type = 'hopo';
        }
      }
      notes.push(note);
    }

    currentTrackNotes = [];
    hopoTicks = new Set();
    tapTicks = new Set();
    cymbalMarkers = new Map();
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === '{') continue;

    if (line === '}') {
      flushTrack();
      currentSection = '';
      continue;
    }

    if (line.startsWith('[') && line.endsWith(']')) {
      flushTrack();
      currentSection = line.slice(1, -1).trim();
      continue;
    }

    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    const rawValue = line.slice(eqIndex + 1).trim();

    if (currentSection === 'Song') {
      const value = stripQuotes(rawValue);
      switch (key) {
        case 'Name':
          metadata.name = value;
          break;
        case 'Artist':
          metadata.artist = value;
          break;
        case 'Charter':
          metadata.charter = value;
          break;
        case 'Album':
          metadata.album = value;
          break;
        case 'Year':
          metadata.year = value;
          break;
        case 'Genre':
          metadata.genre = value;
          break;
        case 'Offset': {
          const parsedOffset = parseFloat(value);
          if (Number.isFinite(parsedOffset) && parsedOffset >= 0) {
            metadata.offset = parsedOffset;
          }
          break;
        }
        case 'Resolution': {
          const parsedRes = parseInt(value, 10);
          if (Number.isFinite(parsedRes) && parsedRes > 0) {
            ticksPerBeat = parsedRes;
          }
          break;
        }
      }
      continue;
    }

    if (currentSection === 'SyncTrack') {
      const tick = parseInt(key, 10);
      if (!Number.isFinite(tick)) continue;
      const parts = rawValue.split(/\s+/);
      if (parts[0] === 'B' && parts[1]) {
        const milliBpm = parseInt(parts[1], 10);
        if (Number.isFinite(milliBpm) && milliBpm > 0) {
          const roundedBpm = Math.round((milliBpm / 1000) * 10) / 10;
          if (tick === 0) {
            bpm = roundedBpm;
          }
          const existing = bpms.find((b) => b.tick === tick);
          if (existing) {
            existing.bpm = roundedBpm;
          } else {
            bpms.push({ tick, bpm: roundedBpm });
          }
        }
      } else if (parts[0] === 'TS' && parts[1]) {
        const numerator = parseInt(parts[1], 10);
        const denomExp = parts[2] !== undefined ? parseInt(parts[2], 10) : 2;
        if (Number.isFinite(numerator) && numerator > 0) {
          const denominator = Number.isFinite(denomExp) ? Math.pow(2, denomExp) : 4;
          timeSignatures.push({ tick: Math.max(0, tick), numerator, denominator });
        }
      }
      continue;
    }

    if (currentSection === 'Events') {
      const tick = parseInt(key, 10);
      if (!Number.isFinite(tick)) continue;
      const match = rawValue.match(/^E\s+"(.*)"$/);
      if (!match) continue;

      const eventBody = match[1];
      if (eventBody === 'phrase_start') {
        vocalPhrasePendingStart = true;
      } else if (eventBody === 'phrase_end') {
        const lastVocal = [...notes].reverse().find((n) => n.instrument === 'vocals');
        if (lastVocal) {
          lastVocal.phraseEnd = true;
          if (tick > lastVocal.tick) {
            lastVocal.duration = tick - lastVocal.tick;
          }
        }
        vocalPhrasePendingStart = false;
      } else if (eventBody.startsWith('section ')) {
        const secName = eventBody.slice('section '.length).trim();
        if (secName) {
          sections.push({ tick: Math.max(0, tick), name: secName });
        }
      } else if (eventBody.startsWith('lyric ')) {
        const lyric = eventBody.slice('lyric '.length).trim();
        if (lyric) {
          lyricWords.push(lyric);
          notes.push({
            id: nextId('chart-voc'),
            tick,
            lane: 0,
            duration: 96,
            difficulty: 'expert',
            instrument: 'vocals',
            lyric,
            phraseStart: vocalPhrasePendingStart || undefined,
          });
          vocalPhrasePendingStart = false;
        }
      }
      continue;
    }

    const trackMeta = TRACK_HEADER_MAP[currentSection];
    if (trackMeta) {
      const tick = parseInt(key, 10);
      if (!Number.isFinite(tick)) continue;
      const parts = rawValue.split(/\s+/);
      const eventType = parts[0];

      if (eventType === 'N' && parts.length >= 3) {
        const lane = parseInt(parts[1], 10);
        const duration = Math.max(0, parseInt(parts[2], 10) || 0);
        if (!Number.isFinite(lane)) continue;

        if (trackMeta.instrument === 'drums' && lane >= 66 && lane <= 68) {
          const padLane = lane - 64; // 66->2 (Yellow), 67->3 (Blue), 68->4 (Green)
          const existingSet = cymbalMarkers.get(tick) || new Set<number>();
          existingSet.add(padLane);
          cymbalMarkers.set(tick, existingSet);
          continue;
        }
        if (trackMeta.instrument !== 'drums' && lane === 5) {
          hopoTicks.add(tick);
          continue;
        }
        if (trackMeta.instrument !== 'drums' && lane === 6) {
          tapTicks.add(tick);
          continue;
        }
        if ((lane >= 0 && lane <= 4) || lane === 7) {
          currentTrackNotes.push({
            id: nextId('chart-note'),
            tick,
            lane,
            duration,
            difficulty: trackMeta.difficulty,
            instrument: trackMeta.instrument,
            type: trackMeta.instrument === 'drums' && lane === 0 ? 'kick_pedal' : 'strum',
          });
        }
      } else if (eventType === 'S' && parts.length >= 3) {
        const specialType = parseInt(parts[1], 10);
        const duration = Math.max(0, parseInt(parts[2], 10) || 0);
        if (specialType === 2) {
          currentTrackNotes.push({
            id: nextId('chart-sp'),
            tick,
            lane: 0,
            duration,
            difficulty: trackMeta.difficulty,
            instrument: trackMeta.instrument,
            type: 'star_power',
          });
        } else if (specialType === 1) {
          currentTrackNotes.push({
            id: nextId('chart-solo'),
            tick,
            lane: 0,
            duration,
            difficulty: trackMeta.difficulty,
            instrument: trackMeta.instrument,
            type: 'solo',
          });
        }
      }
    }
  }

  flushTrack();

  const normalizedBpms = normalizeBPMs(
    bpms.length > 0 ? bpms : [{ tick: 0, bpm }]
  );
  const normalizedTimeSignatures = normalizeTimeSignatures(timeSignatures);

  return {
    notes,
    bpm: normalizedBpms[0].bpm,
    bpms: normalizedBpms,
    timeSignatures: normalizedTimeSignatures,
    sections: sections.sort((a, b) => a.tick - b.tick),
    ticksPerBeat,
    metadata,
    lyricsText: lyricWords.join(' '),
  };
}
