import { describe, expect, it } from 'vitest';
import { writeMidi } from 'midi-file';
import { exportToMidiFile } from '../midi/midiExporter';
import { parseMidiFile } from '../midi/midiImporter';
import type { Note } from '../../store/useChartStore';

describe('midiImporter', () => {
  it('round-trips guitar, drums, vocals, BPMs, and time signatures from exportToMidiFile', () => {
    const notes: Note[] = [
      { id: 'g1', tick: 192, lane: 0, duration: 0, difficulty: 'expert', instrument: 'guitar', type: 'strum' },
      { id: 'g2', tick: 288, lane: 1, duration: 192, difficulty: 'expert', instrument: 'guitar', type: 'hopo' },
      { id: 'gsp', tick: 192, lane: 0, duration: 384, difficulty: 'expert', instrument: 'guitar', type: 'star_power' },
      { id: 'd0', tick: 192, lane: 0, duration: 0, difficulty: 'expert', instrument: 'drums', type: 'kick_pedal' },
      { id: 'd2', tick: 384, lane: 2, duration: 0, difficulty: 'expert', instrument: 'drums', type: 'cymbal' },
      { id: 'd3', tick: 576, lane: 3, duration: 0, difficulty: 'expert', instrument: 'drums', type: 'strum' },
      { id: 'v1', tick: 192, lane: 0, duration: 96, difficulty: 'expert', instrument: 'vocals', lyric: 'New', phraseStart: true },
      { id: 'v2', tick: 384, lane: 0, duration: 144, difficulty: 'expert', instrument: 'vocals', lyric: 'Woman', phraseEnd: true },
    ];

    const bytes = exportToMidiFile(
      notes,
      [{ tick: 0, bpm: 138 }],
      { name: 'Roundtrip MIDI' },
      192,
      [{ tick: 0, numerator: 3, denominator: 4 }]
    );

    const parsed = parseMidiFile(bytes);
    expect(parsed.ticksPerBeat).toBe(192);
    expect(parsed.bpm).toBe(138);
    expect(parsed.timeSignatures).toEqual([{ tick: 0, numerator: 3, denominator: 4 }]);

    const guitar = parsed.notes.filter((n) => n.instrument === 'guitar' && n.difficulty === 'expert');
    expect(guitar.find((n) => n.tick === 192 && n.type === 'strum')).toBeTruthy();
    expect(guitar.find((n) => n.tick === 288 && n.type === 'hopo')?.duration).toBe(192);
    expect(guitar.find((n) => n.type === 'star_power')).toMatchObject({ tick: 192, duration: 384 });

    const drums = parsed.notes.filter((n) => n.instrument === 'drums' && n.difficulty === 'expert');
    expect(drums.find((n) => n.tick === 192 && n.lane === 0)?.type).toBe('kick_pedal');
    expect(drums.find((n) => n.tick === 384 && n.lane === 2)?.type).toBe('cymbal');
    expect(drums.find((n) => n.tick === 576 && n.lane === 3)?.type).toBe('strum');

    const vocals = parsed.notes.filter((n) => n.instrument === 'vocals');
    expect(vocals).toHaveLength(2);
    expect(vocals[0]).toMatchObject({ tick: 192, lyric: 'New', duration: 96, phraseStart: true });
    expect(vocals[1]).toMatchObject({ tick: 384, lyric: 'Woman', duration: 144, phraseEnd: true });
  });

  it('scales 480 TPB Rock Band MIDIs onto 192 TPB with note-105 phrases, sections, and metadata', () => {
    const rb3Midi = writeMidi({
      header: { format: 1, numTracks: 3, ticksPerBeat: 480 },
      tracks: [
        [
          { deltaTime: 0, type: 'setTempo', microsecondsPerBeat: 500000 }, // 120 BPM
          { deltaTime: 0, type: 'timeSignature', numerator: 4, denominator: 4, metronome: 24, thirtyseconds: 8 },
          { deltaTime: 0, type: 'endOfTrack' },
        ],
        [
          { deltaTime: 0, type: 'trackName', text: 'EVENTS' },
          { deltaTime: 480, type: 'text', text: '[section chorus_1]' },
          { deltaTime: 0, type: 'endOfTrack' },
        ],
        [
          { deltaTime: 0, type: 'trackName', text: 'PART VOCALS' },
          // Phrase 105 spans 480..1200 -> scales to 192..480
          { deltaTime: 480, type: 'noteOn', channel: 0, noteNumber: 105, velocity: 96 },
          { deltaTime: 0, type: 'lyrics', text: 'Aun' },
          { deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: 67, velocity: 96 },
          { deltaTime: 240, type: 'noteOn', channel: 0, noteNumber: 67, velocity: 0 }, // vel 0 = noteOff -> duration 96 scaled
          { deltaTime: 120, type: 'lyrics', text: 'ti' },
          { deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: 69, velocity: 96 },
          { deltaTime: 360, type: 'noteOn', channel: 0, noteNumber: 69, velocity: 0 },
          { deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: 105, velocity: 0 },
          { deltaTime: 0, type: 'endOfTrack' },
        ],
      ],
    });

    const parsed = parseMidiFile(rb3Midi, { name: 'New Woman', artist: 'LISA ft. ROSALÍA' });
    expect(parsed.ticksPerBeat).toBe(192);
    expect(parsed.metadata.name).toBe('New Woman');
    expect(parsed.sections).toEqual([{ tick: 192, name: 'Chorus 1' }]);

    const vocals = parsed.notes.filter((n) => n.instrument === 'vocals');
    expect(vocals).toHaveLength(2);
    expect(vocals[0]).toMatchObject({ tick: 192, duration: 96, lyric: 'Aun', phraseStart: true });
    expect(vocals[1]).toMatchObject({ tick: 336, duration: 144, lyric: 'ti', phraseEnd: true });
  });
});
