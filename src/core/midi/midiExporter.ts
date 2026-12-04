import { parseMidi, writeMidi, MidiData, MidiEvent } from 'midi-file';
import { Note } from '../../store/useChartStore';
import { BPMChange, TimeSignatureChange, normalizeTimeSignatures } from '../utils/timeUtils';
import type { ChartMetadata } from '../chartExporter';

export const exportToMidiFile = (
  notesList: Note[],
  bpmsList: BPMChange[],
  activeMeta: Pick<ChartMetadata, 'name'>,
  resolution: number = 192,
  timeSignatures?: TimeSignatureChange[],
  harmonyMidi?: string
): Uint8Array => {
  const harmonies = harmonyMidi
    ? parseMidi(Uint8Array.from(atob(harmonyMidi), char => char.charCodeAt(0)))
    : undefined;
  const outputResolution = harmonies?.header.ticksPerBeat || resolution;
  // 1. Create base MIDI structure
  const midiData: MidiData = {
    header: {
      format: 1, // Multi-track
      numTracks: 0,
      ticksPerBeat: outputResolution
    },
    tracks: []
  };

  // Helper to convert absolute tick to delta time array
  const createDeltaEvents = (events: { tick: number; event: Omit<MidiEvent, 'deltaTime'> }[]): MidiEvent[] => {
    // Sort by absolute tick
    events.sort((a, b) => a.tick - b.tick);
    
    let lastTick = 0;
    return events.map(e => {
      const tick = Math.round(e.tick * outputResolution / resolution);
      const delta = Math.max(0, tick - lastTick);
      lastTick = tick;
      return {
        ...e.event,
        deltaTime: delta
      } as MidiEvent;
    });
  };

  // Track 0: Sync and Events
  const tsList = normalizeTimeSignatures(timeSignatures);
  const syncEvents: { tick: number; event: Omit<MidiEvent, 'deltaTime'> }[] = [
    {
      tick: 0,
      event: { type: 'trackName', text: activeMeta.name }
    }
  ];

  tsList.forEach((ts) => {
    syncEvents.push({
      tick: ts.tick,
      event: {
        type: 'timeSignature',
        numerator: ts.numerator,
        denominator: ts.denominator,
        metronome: 24,
        thirtyseconds: 8,
      },
    });
  });

  bpmsList.forEach(b => {
    syncEvents.push({
      tick: b.tick,
      event: { type: 'setTempo', microsecondsPerBeat: Math.round(60000000 / b.bpm) }
    });
  });

  midiData.tracks.push(createDeltaEvents(syncEvents));

  // Instrument mapping to Track Names
  const instrumentTrackMap = {
    guitar: 'PART GUITAR',
    bass: 'PART BASS',
    drums: 'PART DRUMS',
    vocals: 'PART VOCALS'
  } as const;

  const diffBaseNote = {
    easy: 60,
    medium: 72,
    hard: 84,
    expert: 96
  };

  // Group notes by instrument
  for (const [instKey, trackName] of Object.entries(instrumentTrackMap)) {
    const instNotes = notesList.filter(n => n.instrument === instKey);
    if (instNotes.length === 0) continue;

    const trackEvents: { tick: number; event: Omit<MidiEvent, 'deltaTime'> }[] = [];
    trackEvents.push({ tick: 0, event: { type: 'trackName', text: trackName } });

    let phraseStart: number | undefined;
    if (instKey === 'vocals') instNotes.sort((a, b) => a.tick - b.tick);
    instNotes.forEach(note => {
      if (instKey === 'vocals') {
        if (note.phraseStart) {
          if (phraseStart !== undefined) trackEvents.push({ tick: phraseStart, event: { type: 'text', text: '[phrase_start]' } });
          phraseStart = note.tick;
        }
        if (note.lyric) trackEvents.push({ tick: note.tick, event: { type: 'lyrics', text: note.lyric } });
        const pitch = note.vocalPitch === undefined && note.lyric ? 84 : note.vocalPitch;
        if (typeof pitch === 'number') {
          trackEvents.push({ tick: note.tick, event: { type: 'noteOn', channel: 0, noteNumber: pitch, velocity: 100 } });
          trackEvents.push({ tick: note.tick + (note.duration || 48), event: { type: 'noteOff', channel: 0, noteNumber: pitch, velocity: 0 } });
        }
        if (note.phraseEnd) {
          const end = note.tick + (note.duration || 48);
          if (phraseStart === undefined) {
            trackEvents.push({ tick: end, event: { type: 'text', text: '[phrase_end]' } });
          } else {
            trackEvents.push({ tick: phraseStart, event: { type: 'noteOn', channel: 0, noteNumber: 105, velocity: 100 } });
            trackEvents.push({ tick: end, event: { type: 'noteOff', channel: 0, noteNumber: 105, velocity: 0 } });
            phraseStart = undefined;
          }
        }
      } else {
        // Guitar, Bass, Drums
        const base = diffBaseNote[note.difficulty];
        
        if (note.type === 'star_power') {
          // Overdrive is 116 for all difficulties
          trackEvents.push({ tick: note.tick, event: { type: 'noteOn', channel: 0, noteNumber: 116, velocity: 100 } });
          trackEvents.push({ tick: note.tick + note.duration, event: { type: 'noteOff', channel: 0, noteNumber: 116, velocity: 0 } });
        } else if (note.type === 'solo') {
          // Solo is 103
          trackEvents.push({ tick: note.tick, event: { type: 'noteOn', channel: 0, noteNumber: 103, velocity: 100 } });
          trackEvents.push({ tick: note.tick + note.duration, event: { type: 'noteOff', channel: 0, noteNumber: 103, velocity: 0 } });
        } else {
          // Normal note
          const noteNumber = base + note.lane; // lane 0=green/kick, 1=red, etc.
          trackEvents.push({ tick: note.tick, event: { type: 'noteOn', channel: 0, noteNumber, velocity: 100 } });
          trackEvents.push({ tick: note.tick + note.duration, event: { type: 'noteOff', channel: 0, noteNumber, velocity: 0 } });

          if (instKey === 'drums') {
            // Pro Drums MIDI spec: pads 2..4 default to cymbals unless tom markers 110..112 are active
            if (note.lane >= 2 && note.lane <= 4 && note.type !== 'cymbal') {
              const tomMarker = 108 + note.lane; // 110=Yellow Tom, 111=Blue Tom, 112=Green Tom
              trackEvents.push({ tick: note.tick, event: { type: 'noteOn', channel: 0, noteNumber: tomMarker, velocity: 100 } });
              trackEvents.push({ tick: note.tick + Math.max(24, note.duration), event: { type: 'noteOff', channel: 0, noteNumber: tomMarker, velocity: 0 } });
            }
          } else {
            // Guitar / Bass force HOPO (base+5) / force Strum (base+6)
            if (note.type === 'hopo') {
              const forceHopoNote = base + 5; // e.g. 101 for Expert
              trackEvents.push({ tick: note.tick, event: { type: 'noteOn', channel: 0, noteNumber: forceHopoNote, velocity: 100 } });
              trackEvents.push({ tick: note.tick + (note.duration || 48), event: { type: 'noteOff', channel: 0, noteNumber: forceHopoNote, velocity: 0 } });
            } else if (note.type === 'strum') {
              const forceStrumNote = base + 6; // e.g. 102 for Expert
              trackEvents.push({ tick: note.tick, event: { type: 'noteOn', channel: 0, noteNumber: forceStrumNote, velocity: 100 } });
              trackEvents.push({ tick: note.tick + (note.duration || 48), event: { type: 'noteOff', channel: 0, noteNumber: forceStrumNote, velocity: 0 } });
            }
          }
        }
      }
    });

    if (phraseStart !== undefined) trackEvents.push({ tick: phraseStart, event: { type: 'text', text: '[phrase_start]' } });
    trackEvents.push({
      tick: trackEvents.length > 0 ? Math.max(...trackEvents.map(e => e.tick)) + 192 : 0,
      event: { type: 'endOfTrack' }
    });

    midiData.tracks.push(createDeltaEvents(trackEvents));
  }
  
  if (harmonies) midiData.tracks.push(...harmonies.tracks);
  midiData.header.numTracks = midiData.tracks.length;

  return writeMidi(midiData);
};
