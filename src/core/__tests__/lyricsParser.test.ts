import { describe, expect, it } from 'vitest';
import { buildVocalNotesFromStanzas, parseTimestampedLyrics } from '../lyricsParser';

describe('parseTimestampedLyrics', () => {
  it('parses [mm:ss], [mm:ss.ms], [hh:mm:ss], and [seconds] formats', () => {
    const input = `
      [00:12] Primera linea
      [01:05.50] Segunda linea
      [01:02:03] Con horas
      [42.25] Solo segundos
    `;

    const parsed = parseTimestampedLyrics(input);
    expect(parsed).toEqual([
      { seconds: 12, text: 'Primera linea' },
      { seconds: 42.25, text: 'Solo segundos' },
      { seconds: 65.5, text: 'Segunda linea' },
      { seconds: 3723, text: 'Con horas' },
    ]);
  });

  it('ignores blank lines, lines without timestamps, and timestamps without text', () => {
    const input = `
      linea sin tiempo
      [00:10]
      
      [00:15] valida
    `;

    expect(parseTimestampedLyrics(input)).toEqual([
      { seconds: 15, text: 'valida' },
    ]);
  });

  it('parses standard .lrc with metadata, [offset], multi-timestamps, and sorted output', () => {
    const lrc = [
      '\uFEFF[ti:Mi Cancion]',
      '[ar:Banda Ejemplo]',
      '[offset:500]',
      '[00:10.50][00:40.50]Coro repetido',
      '[00:05.00]Verso inicial',
    ].join('\r\n');

    expect(parseTimestampedLyrics(lrc)).toEqual([
      { seconds: 4.5, text: 'Verso inicial' },
      { seconds: 10, text: 'Coro repetido' },
      { seconds: 40, text: 'Coro repetido' },
    ]);
  });

  it('parses Enhanced LRC inline word timings (<mm:ss.xx>)', () => {
    const elrc = '[00:12.00]<00:12.00>Ho- <00:12.50>la <00:13.00>mundo';
    const parsed = parseTimestampedLyrics(elrc);

    expect(parsed).toEqual([
      {
        seconds: 12,
        text: 'Ho- la mundo',
        words: [
          { seconds: 12, text: 'Ho-' },
          { seconds: 12.5, text: 'la' },
          { seconds: 13, text: 'mundo' },
        ],
      },
    ]);
  });

  it('parses .srt and .vtt subtitle formats with endSeconds and strips HTML formatting', () => {
    const srt = `1
00:00:04,000 --> 00:00:06,500
<i>Primera</i> estrofa

2
00:00:08,000 --> 00:00:10,000
Segunda estrofa`;

    expect(parseTimestampedLyrics(srt)).toEqual([
      { seconds: 4, endSeconds: 6.5, text: 'Primera estrofa' },
      { seconds: 8, endSeconds: 10, text: 'Segunda estrofa' },
    ]);

    const vtt = `WEBVTT

00:12.250 --> 00:15.000
<c>Verso VTT</c>`;

    expect(parseTimestampedLyrics(vtt)).toEqual([
      { seconds: 12.25, endSeconds: 15, text: 'Verso VTT' },
    ]);
  });

  it('builds non-overlapping vocal notes from standard stanzas and enhanced LRC words', () => {
    const bpms = [{ tick: 0, bpm: 120 }]; // 2 beats/sec = 384 ticks/sec
    const stanzas = [
      { seconds: 0, text: 'uno dos tres cuatro' }, // only 1 second before next stanza -> compresses cleanly
      {
        seconds: 1,
        text: 'canta ya',
        words: [
          { seconds: 1.0, text: 'canta' },
          { seconds: 1.5, text: 'ya' },
        ],
      },
    ];

    const { newVocalNotes } = buildVocalNotesFromStanzas({
      stanzas,
      bpms,
      ticksPerBeat: 192,
      activeDifficulty: 'expert',
      existingNotes: [],
    });

    expect(newVocalNotes).toHaveLength(6);
    const stanza1Notes = newVocalNotes.slice(0, 4);
    const stanza2Notes = newVocalNotes.slice(4);

    // Every word in stanza 1 finishes before stanza 2 starts at tick 384
    expect(Math.max(...stanza1Notes.map((n) => n.tick + n.duration))).toBeLessThanOrEqual(stanza2Notes[0].tick);
    expect(stanza1Notes[0].phraseStart).toBe(true);
    expect(stanza1Notes[3].phraseEnd).toBe(true);

    // Enhanced LRC words align to 1.0s (tick 384) and 1.5s (tick 576)
    expect(stanza2Notes[0].tick).toBe(384);
    expect(stanza2Notes[1].tick).toBe(576);
    expect(stanza2Notes[0].phraseStart).toBe(true);
    expect(stanza2Notes[1].phraseEnd).toBe(true);
  });
});
