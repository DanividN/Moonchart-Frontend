import { describe, expect, it } from 'vitest';
import type { Note } from '../../store/useChartStore';
import { buildKaraokePhrases } from '../karaoke';
import { exportToChartFile } from '../chartExporter';
import { parseChartFile } from '../chartImporter';
import { exportToMidiFile } from '../midi/midiExporter';
import { parseMidiFile } from '../midi/midiImporter';

function vocals(lyrics: string[]): Note[] {
  return lyrics.map((lyric, i) => ({
    id: String(i), instrument: 'vocals', difficulty: 'expert', lane: 0,
    tick: i * 96, duration: 72, lyric,
  }));
}

describe('karaoke display', () => {
  it('joins syllables and highlights the preceding syllable through each slide', () => {
    const notes = vocals(['Fo-', 'cus', 'on', 'my', 'mind', '+', 'wom-', '+', 'an', '+', '+']);
    const [phrase] = buildKaraokePhrases(notes);
    expect(phrase.text).toBe('Focus on my mind woman');
    expect(phrase.syllables.slice(-2)).toEqual([
      { text: ' wom', tick: 576, endTick: 744 },
      { text: 'an', tick: 768, endTick: 1032 },
    ]);
  });

  it('formats the next phrase independently and keeps literal hyphens and punctuation', () => {
    const notes = vocals(['+', 'di-^', 'a#', '+', '+', "I'm", 'well=', 'known!']);
    notes[3].phraseEnd = true;
    expect(buildKaraokePhrases(notes).map(p => p.text)).toEqual(['dia', "I'm well-known!"]);
    expect(buildKaraokePhrases(vocals(['+', '+']))).toEqual([]);
  });

  it('keeps words together at automatic line breaks', () => {
    const [first, next] = buildKaraokePhrases(vocals([
      'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'co-', '+', 'ra-', 'zón', '+', 'fin',
    ]));
    expect(first.text).toBe('uno dos tres cuatro cinco seis siete corazón');
    expect(next.text).toBe('fin');
  });

  it('preserves the original lyric events and ticks in chart and MIDI exports after rendering', () => {
    const notes = vocals(['wom-', 'an', '+', '+', 'new^', 'di-^', 'a#']);
    const events = (list: Note[]) => list.map(n => [n.tick, n.lyric]);
    const original = events(notes);
    expect(buildKaraokePhrases(notes)[0].text).toBe('woman new dia');
    const meta = { name: 'Karaoke', artist: '', album: '', charter: '', year: '', genre: '',
      diff_guitar: 0, diff_bass: 0, diff_drums: 0, diff_vocals: 1, diff_band: 1 };
    const tempos = [{ tick: 0, bpm: 120 }];
    const chart = parseChartFile(exportToChartFile(notes, tempos, meta, 'expert'));
    const midi = parseMidiFile(exportToMidiFile(notes, tempos, meta));
    expect(events(chart.notes)).toEqual(original);
    expect(events(midi.notes)).toEqual(original);
  });
});
