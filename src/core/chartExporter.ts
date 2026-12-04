import type { Note } from '../store/useChartStore';
import {
  BPMChange,
  TimeSignatureChange,
  normalizeBPMs,
  normalizeTimeSignatures,
  tickToSeconds,
} from './utils/timeUtils';

export interface ChartSection {
  tick: number;
  name: string;
}

export interface ChartMetadata {
  name: string;
  artist: string;
  album: string;
  charter: string;
  year: string;
  genre: string;
  diff_guitar: number;
  diff_bass: number;
  diff_drums: number;
  diff_vocals: number;
  diff_band: number;
  offset?: number;
}

type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';

function sanitizeQuotedValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/"/g, "'");
}

function sanitizeIniValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function resolveBpmsList(bpmOrBpms: number | BPMChange[]): BPMChange[] {
  if (Array.isArray(bpmOrBpms)) {
    return normalizeBPMs(bpmOrBpms);
  }
  const safeBpm = Number.isFinite(bpmOrBpms) && bpmOrBpms > 0 ? bpmOrBpms : 120;
  return [{ tick: 0, bpm: safeBpm }];
}

/**
 * Serializes chart notes, sync track, and vocal lyrics into Clone Hero `.chart` format.
 */
export function exportToChartFile(
  notesList: Note[],
  bpmOrBpms: number | BPMChange[],
  activeMeta: ChartMetadata,
  activeDifficulty: Difficulty = 'expert',
  resolution: number = 192,
  timeSignatures?: TimeSignatureChange[],
  sections?: ChartSection[]
): string {
  const bpmsList = resolveBpmsList(bpmOrBpms);
  const tsList = normalizeTimeSignatures(timeSignatures);
  const audioOffset = activeMeta.offset || 0;

  let output = `[Song]
{
  Name = "${sanitizeQuotedValue(activeMeta.name)}"
  Artist = "${sanitizeQuotedValue(activeMeta.artist)}"
  Charter = "${sanitizeQuotedValue(activeMeta.charter)}"
  Album = "${sanitizeQuotedValue(activeMeta.album)}"
  Year = "${sanitizeQuotedValue(activeMeta.year)}"
  Genre = "${sanitizeQuotedValue(activeMeta.genre)}"
  Offset = ${audioOffset}
  Resolution = ${resolution}
  Player2 = bass
  Difficulty = 0
  PreviewStart = 0
  PreviewLength = 0
  SyncTrack = 0
}
`;
  const syncLines: Array<{ tick: number; order: number; line: string }> = [];
  tsList.forEach((ts) => {
    const denomExp = Math.round(Math.log2(ts.denominator));
    const tsText = denomExp === 2 ? `TS ${ts.numerator}` : `TS ${ts.numerator} ${denomExp}`;
    syncLines.push({ tick: ts.tick, order: 0, line: `  ${ts.tick} = ${tsText}` });
  });
  bpmsList.forEach((b) => {
    syncLines.push({ tick: b.tick, order: 1, line: `  ${b.tick} = B ${Math.round(b.bpm * 1000)}` });
  });
  syncLines.sort((a, b) => a.tick - b.tick || a.order - b.order);

  output += `[SyncTrack]\n{\n${syncLines.map((s) => s.line).join('\n')}\n}\n`;

  // 1. Serialize Vocals inside Events track as Clone Hero standard lyrics
  let vocalNotes = notesList.filter(
    (n) => n.instrument === 'vocals' && n.difficulty === activeDifficulty
  );
  if (vocalNotes.length === 0) {
    const diffOrder: Difficulty[] = ['expert', 'hard', 'medium', 'easy'];
    for (const d of diffOrder) {
      const found = notesList.filter((n) => n.instrument === 'vocals' && n.difficulty === d);
      if (found.length > 0) {
        vocalNotes = found;
        break;
      }
    }
  }

  vocalNotes = vocalNotes.filter(n => n.lyric || n.vocalPitch === undefined).sort((a, b) => a.tick - b.tick);

  const eventLines: Array<{ tick: number; line: string }> = [];

  const normalizedSections = [...(sections || [])]
    .filter((s) => s.name && s.name.trim())
    .sort((a, b) => a.tick - b.tick);
  for (const sec of normalizedSections) {
    eventLines.push({
      tick: Math.max(0, Math.round(sec.tick)),
      line: `  ${Math.max(0, Math.round(sec.tick))} = E "section ${sanitizeQuotedValue(sec.name.trim())}"`,
    });
  }

  if (vocalNotes.length > 0) {
    let isPhraseActive = false;
    let wordsInPhrase = 0;

    for (let i = 0; i < vocalNotes.length; i++) {
      const note = vocalNotes[i];
      const prevNote = i > 0 ? vocalNotes[i - 1] : null;

      const shouldStartNewPhrase =
        note.phraseStart ||
        !isPhraseActive ||
        (note.phraseStart === undefined &&
          ((prevNote && note.tick - prevNote.tick > 768) || wordsInPhrase >= 6));

      if (shouldStartNewPhrase) {
        if (isPhraseActive && prevNote) {
          const endTick = prevNote.tick + (prevNote.duration || 96);
          eventLines.push({ tick: endTick, line: `  ${endTick} = E "phrase_end"` });
        }
        eventLines.push({ tick: note.tick, line: `  ${note.tick} = E "phrase_start"` });
        isPhraseActive = true;
        wordsInPhrase = 0;
      }

      const lyricText = sanitizeQuotedValue(note.lyric || 'la');
      eventLines.push({ tick: note.tick, line: `  ${note.tick} = E "lyric ${lyricText}"` });
      wordsInPhrase++;

      if (note.phraseEnd || (note.phraseEnd === undefined && i === vocalNotes.length - 1)) {
        const endTick = note.tick + (note.duration || 96);
        eventLines.push({ tick: endTick, line: `  ${endTick} = E "phrase_end"` });
        isPhraseActive = false;
      }
    }

    if (isPhraseActive) {
      const lastNote = vocalNotes[vocalNotes.length - 1];
      const endTick = lastNote.tick + (lastNote.duration || 96);
      eventLines.push({ tick: endTick, line: `  ${endTick} = E "phrase_end"` });
    }
  }

  eventLines.sort((a, b) => a.tick - b.tick);
  output += `[Events]\n{\n${eventLines.length > 0 ? `${eventLines.map((e) => e.line).join('\n')}\n` : ''}}\n`;

  // 2. Define the difficulty levels and instrument mappings
  const difficulties: ReadonlyArray<{ key: Difficulty; label: string }> = [
    { key: 'easy', label: 'Easy' },
    { key: 'medium', label: 'Medium' },
    { key: 'hard', label: 'Hard' },
    { key: 'expert', label: 'Expert' },
  ];

  const instrumentTrackMap = {
    guitar: 'Single',
    bass: 'DoubleBass',
    drums: 'Drums',
  } as const;

  difficulties.forEach(({ key: diffKey, label: diffLabel }) => {
    Object.entries(instrumentTrackMap).forEach(([instKey, trackSuffix]) => {
      const trackNotes = notesList
        .filter((n) => n.instrument === instKey && n.difficulty === diffKey)
        .sort((a, b) => a.tick - b.tick);

      if (trackNotes.length > 0) {
        output += `[${diffLabel}${trackSuffix}]\n{\n`;
        trackNotes.forEach((note) => {
          if (note.type === 'star_power') {
            output += `  ${note.tick} = S 2 ${note.duration}\n`;
            output += `  ${note.tick} = N ${note.lane} ${note.duration}\n`;
          } else if (note.type === 'solo') {
            output += `  ${note.tick} = S 1 ${note.duration}\n`;
            output += `  ${note.tick} = N ${note.lane} ${note.duration}\n`;
          } else {
            output += `  ${note.tick} = N ${note.lane} ${note.duration}\n`;
            if (instKey === 'drums') {
              if (note.type === 'cymbal' && note.lane >= 2 && note.lane <= 4) {
                output += `  ${note.tick} = N ${64 + note.lane} 0\n`;
              }
            } else if (note.type === 'hopo') {
              output += `  ${note.tick} = N 5 0\n`;
            } else if (note.type === 'tap') {
              output += `  ${note.tick} = N 6 0\n`;
            }
          }
        });
        output += `}\n`;
      }
    });
  });

  return output;
}

/**
 * Generates Clone Hero `song.ini` metadata content.
 */
export function generateSongIniContent(
  notesList: Note[],
  bpmOrBpms: number | BPMChange[],
  activeMeta: ChartMetadata,
  resolution: number = 192
): string {
  const bpmsList = resolveBpmsList(bpmOrBpms);
  const maxTick = notesList.length > 0 ? Math.max(...notesList.map((n) => n.tick)) : 1000;
  const songLengthMs = Math.floor(tickToSeconds(maxTick, bpmsList, resolution) * 1000);

  return `[song]
name = ${sanitizeIniValue(activeMeta.name)}
artist = ${sanitizeIniValue(activeMeta.artist)}
charter = ${sanitizeIniValue(activeMeta.charter)}
album = ${sanitizeIniValue(activeMeta.album)}
year = ${sanitizeIniValue(activeMeta.year)}
genre = ${sanitizeIniValue(activeMeta.genre)}
song_length = ${songLengthMs}
diff_guitar = ${activeMeta.diff_guitar}
diff_bass = ${activeMeta.diff_bass}
diff_drums = ${activeMeta.diff_drums}
diff_vocals = ${activeMeta.diff_vocals}
diff_band = ${activeMeta.diff_band}
preview_start_time = 0
loading_phrase = Created in Mooncharts Pro!
`;
}
