import { describe, expect, it } from 'vitest';
import { parseTimestampedLyrics } from '../lyricsParser';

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
      { seconds: 65.5, text: 'Segunda linea' },
      { seconds: 3723, text: 'Con horas' },
      { seconds: 42.25, text: 'Solo segundos' },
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
});
