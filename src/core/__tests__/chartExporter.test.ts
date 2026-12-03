import { describe, expect, it } from 'vitest';
import { exportToChartFile, generateSongIniContent, type ChartMetadata } from '../chartExporter';
import type { Note } from '../../store/useChartStore';

const baseMeta: ChartMetadata = {
  name: 'Test "Song"\nTitle',
  artist: 'Band A',
  album: 'Album X',
  charter: 'Tester',
  year: '2026',
  genre: 'Rock',
  diff_guitar: 4,
  diff_bass: 3,
  diff_drums: 5,
  diff_vocals: 2,
  diff_band: 4,
};

describe('chartExporter', () => {
  it('serializes SyncTrack BPM in thousandths and sanitizes metadata', () => {
    const chart = exportToChartFile([], 128.5, baseMeta, 'expert');

    expect(chart).toContain('Name = "Test \'Song\' Title"');
    expect(chart).toContain('0 = B 128500');
    expect(chart).toContain('[Events]\n{\n}');
  });

  it('serializes guitar notes including hopo, tap, star_power, and solo', () => {
    const notes: Note[] = [
      { id: '1', tick: 0, lane: 0, duration: 0, difficulty: 'expert', instrument: 'guitar', type: 'strum' },
      { id: '2', tick: 192, lane: 1, duration: 0, difficulty: 'expert', instrument: 'guitar', type: 'hopo' },
      { id: '3', tick: 384, lane: 2, duration: 0, difficulty: 'expert', instrument: 'guitar', type: 'tap' },
      { id: '4', tick: 576, lane: 3, duration: 192, difficulty: 'expert', instrument: 'guitar', type: 'star_power' },
      { id: '5', tick: 960, lane: 4, duration: 384, difficulty: 'expert', instrument: 'guitar', type: 'solo' },
    ];

    const chart = exportToChartFile(notes, 120, baseMeta, 'expert');
    expect(chart).toContain('[ExpertSingle]');
    expect(chart).toContain('  0 = N 0 0');
    expect(chart).toContain('  192 = N 1 0\n  192 = N 5 0');
    expect(chart).toContain('  384 = N 2 0\n  384 = N 6 0');
    expect(chart).toContain('  576 = S 2 192\n  576 = N 3 192');
    expect(chart).toContain('  960 = S 1 384\n  960 = N 4 384');
  });

  it('serializes vocal notes into [Events] with phrase markers', () => {
    const notes: Note[] = [
      { id: 'v1', tick: 192, lane: 0, duration: 96, difficulty: 'expert', instrument: 'vocals', lyric: 'Hola', phraseStart: true },
      { id: 'v2', tick: 384, lane: 0, duration: 96, difficulty: 'expert', instrument: 'vocals', lyric: 'mundo', phraseEnd: true },
    ];

    const chart = exportToChartFile(notes, 120, baseMeta, 'expert');
    expect(chart).toContain('  192 = E "phrase_start"');
    expect(chart).toContain('  192 = E "lyric Hola"');
    expect(chart).toContain('  384 = E "lyric mundo"');
    expect(chart).toContain('  480 = E "phrase_end"');
  });

  it('computes song_length in song.ini from max tick and BPM', () => {
    const notes: Note[] = [
      { id: '1', tick: 1920, lane: 0, duration: 0, difficulty: 'expert', instrument: 'guitar', type: 'strum' },
    ];

    // 1920 ticks / 192 ticks per beat = 10 beats; at 120 BPM (0.5s/beat) = 5000ms
    const ini = generateSongIniContent(notes, 120, baseMeta, 192);
    expect(ini).toContain('song_length = 5000');
    expect(ini).toContain('name = Test "Song" Title');
    expect(ini).toContain('diff_guitar = 4');
  });

  it('serializes custom and mid-song Time Signatures in [SyncTrack]', () => {
    const chart = exportToChartFile(
      [],
      [{ tick: 0, bpm: 120 }],
      baseMeta,
      'expert',
      192,
      [
        { tick: 0, numerator: 3, denominator: 4 },
        { tick: 1152, numerator: 6, denominator: 8 },
      ]
    );

    expect(chart).toContain('  0 = TS 3');
    expect(chart).toContain('  1152 = TS 6 3');
  });

  it('exports Pro Drums cymbal markers (N 66/67/68 0) on drum lanes 2..4', () => {
    const chart = exportToChartFile(
      [
        { id: 'd1', tick: 192, lane: 0, duration: 0, difficulty: 'expert', instrument: 'drums', type: 'kick_pedal' },
        { id: 'd2', tick: 384, lane: 2, duration: 0, difficulty: 'expert', instrument: 'drums', type: 'cymbal' },
        { id: 'd3', tick: 576, lane: 3, duration: 0, difficulty: 'expert', instrument: 'drums', type: 'strum' },
        { id: 'd4', tick: 768, lane: 4, duration: 0, difficulty: 'expert', instrument: 'drums', type: 'cymbal' },
      ],
      120,
      baseMeta,
      'expert',
      192
    );

    expect(chart).toContain('[ExpertDrums]');
    expect(chart).toContain('  384 = N 2 0\n  384 = N 66 0');
    expect(chart).toContain('  576 = N 3 0');
    expect(chart).not.toContain('  576 = N 67 0');
    expect(chart).toContain('  768 = N 4 0\n  768 = N 68 0');
  });

  it('serializes custom section events into [Events]', () => {
    const chart = exportToChartFile(
      [],
      120,
      baseMeta,
      'expert',
      192,
      undefined,
      [
        { tick: 0, name: 'Intro' },
        { tick: 1536, name: 'Solo Principal' },
      ]
    );
    expect(chart).toContain('  0 = E "section Intro"');
    expect(chart).toContain('  1536 = E "section Solo Principal"');
  });
});
