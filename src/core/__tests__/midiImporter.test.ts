import { describe, expect, it } from 'vitest';
import { useChartStore } from '../../store/useChartStore';
import { parseMidi, writeMidi } from 'midi-file';
import { exportToMidiFile } from '../midi/midiExporter';
import { parseMidiFile } from '../midi/midiImporter';
import type { Note } from '../../store/useChartStore';

describe('midiImporter', () => {
  it('keeps detected lead pitches when accepting individual and bulk suggestions', () => {
    const store = useChartStore.getState;
    store().newProject();
    store().setActiveInstrument('vocals');
    store().setLyricsText('letra de guía');
    const first = { id: 'a', tick: 48, lane: 0, duration: 61, confidence: .95, reason: 'Melodía', vocalPitch: 57 };
    store().setSuggestions([first, { ...first, id: 'b', tick: 120, vocalPitch: 64, lyric: '+' }]);
    store().acceptAISuggestion('a');
    store().acceptAllSuggestions();
    const parsed = parseMidiFile(exportToMidiFile(store().notes, store().bpms, { name: 'Melodía' }));
    expect(parsed.notes.map(n => [n.tick, n.duration, n.vocalPitch, n.lyric]))
      .toEqual([[48, 61, 57, undefined], [120, 61, 64, '+']]);
    store().newProject();
  });

  it('preserves each original harmony event after saving, reloading and editing the lead', () => {
    const voices = ['PART VOCALS', 'HARM1', 'HARM2', 'HARM3'];
    const input = writeMidi({ header: { format: 1, numTracks: 4, ticksPerBeat: 480 },
      tracks: voices.map((name, i) => [
        { deltaTime: 0, type: 'trackName', text: name },
        { deltaTime: 217, type: 'noteOn', channel: 0, noteNumber: 105, velocity: 90 },
        { deltaTime: 4, type: 'lyrics', text: 'can-' },
        { deltaTime: 0, type: 'noteOn', channel: i, noteNumber: 60 + i, velocity: 78 },
        { deltaTime: 138, type: 'noteOff', channel: i, noteNumber: 60 + i, velocity: 12 },
        { deltaTime: 1, type: 'lyrics', text: '+' },
        { deltaTime: 0, type: 'noteOn', channel: i, noteNumber: 64 + i, velocity: 82 },
        { deltaTime: 97, type: 'noteOff', channel: i, noteNumber: 64 + i, velocity: 12 },
        { deltaTime: 23, type: 'noteOff', channel: 0, noteNumber: 105, velocity: 0 },
        { deltaTime: 2, type: 'endOfTrack' },
      ]) });
    const parsed = parseMidiFile(input);
    expect(parsed.notes.map(n => n.vocalPitch)).toEqual([60, 64]);
    const store = useChartStore.getState;
    store().importChartData(parsed);
    const saved = store().exportProject();
    store().newProject();
    expect(store().harmonyMidi).toBeUndefined();
    expect(store().loadProject(saved)).toBe(true);
    store().updateNoteLyric(store().notes[0].id, 'otra');
    const output = parseMidi(exportToMidiFile(store().notes, store().bpms, { name: 'Tema' },
      store().ticksPerBeat, store().timeSignatures, store().harmonyMidi));
    expect(output.header.ticksPerBeat).toBe(480);
    expect(output.tracks.slice(-3)).toEqual(parseMidi(input).tracks.slice(-3));
    expect(output.tracks[1]).toContainEqual(expect.objectContaining({ type: 'lyrics', text: 'otra' }));
    store().importChartData({ ...parsed, harmonyMidi: undefined });
    expect(store().harmonyMidi).toBeUndefined();
  });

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
