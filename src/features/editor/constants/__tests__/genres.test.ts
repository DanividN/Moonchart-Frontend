import { describe, expect, it } from 'vitest';
import { AI_GENRE_OPTIONS, METADATA_GENRE_SUGGESTIONS } from '../genres';

describe('editor genre catalog', () => {
  it('includes regional, tropical, jazz, and orchestral profiles with unique keys', () => {
    const keys = AI_GENRE_OPTIONS.map((g) => g.value);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(
      expect.arrayContaining([
        'auto',
        'pop',
        'ballad',
        'rock',
        'metal',
        'funk',
        'duranguense',
        'merengue',
        'bachata',
        'cumbia',
        'salsa',
        'jazz',
        'orchestral',
      ])
    );
  });

  it('provides non-empty metadata genre suggestions', () => {
    expect(METADATA_GENRE_SUGGESTIONS).toEqual(
      expect.arrayContaining(['Duranguense', 'Merengue', 'Bachata', 'Cumbia', 'Salsa'])
    );
  });
});
