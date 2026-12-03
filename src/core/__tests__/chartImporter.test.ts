import { describe, expect, it } from 'vitest';
import { parseChartFile } from '../chartImporter';
import { exportToChartFile, type ChartMetadata } from '../chartExporter';

describe('chartImporter', () => {
  it('parses metadata, SyncTrack BPM, Events lyrics, and tracks with HOPO/Tap/StarPower/Solo/Drums', () => {
    const sample = `[Song]
{
  Name = "El primer dia sin ti"
  Artist = "Danna Paola"
  Charter = "DanibichoTV"
  Album = "Mundo de caramelo"
  Year = "2026"
  Genre = "Pop"
  Resolution = 192
}
[SyncTrack]
{
  0 = TS 4
  0 = B 135500
}
[Events]
{
  0 = E "section Intro"
  192 = E "phrase_start"
  192 = E "lyric Ayer"
  384 = E "lyric hora"
  480 = E "phrase_end"
  768 = E "section Solo"
}
[ExpertSingle]
{
  192 = N 0 0
  384 = N 1 0
  384 = N 5 0
  576 = N 2 0
  576 = N 6 0
  768 = S 2 384
  960 = S 1 192
  1152 = N 7 96
}
[ExpertDrums]
{
  192 = N 0 0
  384 = N 2 0
  576 = N 2 0
  576 = N 66 0
  768 = N 4 0
  768 = N 68 0
}`;

    const parsed = parseChartFile(sample);
    expect(parsed.bpm).toBe(135.5);
    expect(parsed.ticksPerBeat).toBe(192);
    expect(parsed.metadata).toEqual({
      name: 'El primer dia sin ti',
      artist: 'Danna Paola',
      charter: 'DanibichoTV',
      album: 'Mundo de caramelo',
      year: '2026',
      genre: 'Pop',
    });
    expect(parsed.lyricsText).toBe('Ayer hora');
    expect(parsed.sections).toEqual([
      { tick: 0, name: 'Intro' },
      { tick: 768, name: 'Solo' },
    ]);

    const vocals = parsed.notes.filter((n) => n.instrument === 'vocals');
    expect(vocals).toHaveLength(2);
    expect(vocals[0]).toMatchObject({ lyric: 'Ayer', phraseStart: true });
    expect(vocals[1]).toMatchObject({ lyric: 'hora', phraseEnd: true, duration: 96 });

    const guitar = parsed.notes.filter((n) => n.instrument === 'guitar');
    expect(guitar).toHaveLength(6);
    expect(guitar.find((n) => n.tick === 192)?.type).toBe('strum');
    expect(guitar.find((n) => n.tick === 384)?.type).toBe('hopo');
    expect(guitar.find((n) => n.tick === 576)?.type).toBe('tap');
    expect(guitar.find((n) => n.tick === 768)).toMatchObject({ type: 'star_power', duration: 384 });
    expect(guitar.find((n) => n.tick === 960)).toMatchObject({ type: 'solo', duration: 192 });
    expect(guitar.find((n) => n.tick === 1152)).toMatchObject({ lane: 7, duration: 96 });

    const drums = parsed.notes.filter((n) => n.instrument === 'drums');
    expect(drums).toHaveLength(4);
    expect(drums.find((n) => n.tick === 192)?.type).toBe('kick_pedal');
    expect(drums.find((n) => n.tick === 384)?.type).toBe('strum');
    expect(drums.find((n) => n.tick === 576)?.type).toBe('cymbal');
    expect(drums.find((n) => n.tick === 768)?.type).toBe('cymbal');
  });

  it('round-trips notes cleanly through exportToChartFile -> parseChartFile', () => {
    const meta: ChartMetadata = {
      name: 'Round Trip',
      artist: 'Mooncharts',
      album: 'Test',
      charter: 'Dev',
      year: '2026',
      genre: 'Rock',
      diff_guitar: 3,
      diff_bass: 2,
      diff_drums: 4,
      diff_vocals: 1,
      diff_band: 3,
    };

    const exported = exportToChartFile(
      [
        { id: '1', tick: 192, lane: 0, duration: 0, difficulty: 'expert', instrument: 'guitar', type: 'strum' },
        { id: '2', tick: 384, lane: 2, duration: 96, difficulty: 'expert', instrument: 'guitar', type: 'hopo' },
      ],
      140,
      meta,
      'expert',
      192,
      [
        { tick: 0, numerator: 3, denominator: 4 },
        { tick: 1152, numerator: 6, denominator: 8 },
      ]
    );

    const reimported = parseChartFile(exported);
    expect(reimported.bpm).toBe(140);
    expect(reimported.timeSignatures).toEqual([
      { tick: 0, numerator: 3, denominator: 4 },
      { tick: 1152, numerator: 6, denominator: 8 },
    ]);
    expect(reimported.metadata.name).toBe('Round Trip');
    expect(reimported.notes).toHaveLength(2);
    expect(reimported.notes[1]).toMatchObject({ tick: 384, lane: 2, duration: 96, type: 'hopo' });
  });
});
