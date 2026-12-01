import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useChartStore } from '../useChartStore';

vi.mock('../../core/audio/audioEngine', () => ({
  audioEngine: {
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    getCurrentTime: vi.fn(() => 0),
    getDuration: vi.fn(() => 0),
    getIsPlaying: vi.fn(() => false),
    setStemVolume: vi.fn(),
    setFile: vi.fn(),
  },
}));

describe('useChartStore', () => {
  beforeEach(() => {
    useChartStore.setState({
      notes: [],
      bpm: 120,
      ticksPerBeat: 192,
      activeInstrument: 'guitar',
      activeDifficulty: 'expert',
      activeNoteType: 'strum',
      aiSuggestions: [],
      lyricsText: '',
      historyPast: [],
      historyFuture: [],
    });
  });

  describe('setBpm', () => {
    it('updates BPM within valid range and rounds to 1 decimal', () => {
      useChartStore.getState().setBpm(145.67);
      expect(useChartStore.getState().bpm).toBe(145.7);
    });

    it('clamps BPM to [20, 400]', () => {
      useChartStore.getState().setBpm(5);
      expect(useChartStore.getState().bpm).toBe(20);

      useChartStore.getState().setBpm(999);
      expect(useChartStore.getState().bpm).toBe(400);
    });

    it('ignores NaN and Infinity', () => {
      useChartStore.getState().setBpm(132);
      useChartStore.getState().setBpm(Number.NaN);
      useChartStore.getState().setBpm(Number.POSITIVE_INFINITY);
      expect(useChartStore.getState().bpm).toBe(132);
    });
  });

  describe('addNote and mutual exclusion', () => {
    it('adds a note with active instrument/difficulty and avoids same-lane duplicates', () => {
      const store = useChartStore.getState();
      store.addNote({ tick: 192, lane: 1, duration: 0 });
      store.addNote({ tick: 192, lane: 1, duration: 96 });

      const notes = useChartStore.getState().notes;
      expect(notes).toHaveLength(1);
      expect(notes[0].duration).toBe(96);
      expect(notes[0].instrument).toBe('guitar');
      expect(notes[0].difficulty).toBe('expert');
    });

    it('enforces mutual exclusion between Open Notes (lane 7) and fretted notes on the same tick', () => {
      const store = useChartStore.getState();
      store.addNote({ tick: 384, lane: 0, duration: 0 });
      store.addNote({ tick: 384, lane: 2, duration: 0 });
      expect(useChartStore.getState().notes).toHaveLength(2);

      // Adding Open Note replaces all fretted notes on tick 384
      store.addNote({ tick: 384, lane: 7, duration: 0 });
      let notes = useChartStore.getState().notes;
      expect(notes).toHaveLength(1);
      expect(notes[0].lane).toBe(7);

      // Adding a fretted note replaces the Open Note on tick 384
      store.addNote({ tick: 384, lane: 1, duration: 0 });
      notes = useChartStore.getState().notes;
      expect(notes).toHaveLength(1);
      expect(notes[0].lane).toBe(1);
    });

    it('forces kick_pedal type on drums lane 0', () => {
      useChartStore.getState().setActiveInstrument('drums');
      const note = useChartStore.getState().addNote({ tick: 0, lane: 0, duration: 0 });
      expect(note.type).toBe('kick_pedal');
    });
  });

  describe('undo / redo', () => {
    it('restores previous notes and supports redo', () => {
      const store = useChartStore.getState();
      store.addNote({ tick: 0, lane: 0, duration: 0 });
      store.addNote({ tick: 192, lane: 1, duration: 0 });
      expect(useChartStore.getState().notes).toHaveLength(2);

      useChartStore.getState().undo();
      expect(useChartStore.getState().notes).toHaveLength(1);

      useChartStore.getState().redo();
      expect(useChartStore.getState().notes).toHaveLength(2);

      // New mutation clears redo stack
      useChartStore.getState().undo();
      useChartStore.getState().addNote({ tick: 384, lane: 2, duration: 0 });
      expect(useChartStore.getState().historyFuture).toHaveLength(0);
    });

    it('records undo history when updating vocal lyric and supports commitHistorySnapshot', () => {
      useChartStore.getState().setActiveInstrument('vocals');
      const note = useChartStore.getState().addNote({ tick: 192, lane: 0, duration: 96, lyric: 'hola' });

      useChartStore.getState().updateNoteLyric(note.id, 'mundo');
      expect(useChartStore.getState().notes[0].lyric).toBe('mundo');

      useChartStore.getState().undo();
      expect(useChartStore.getState().notes[0].lyric).toBe('hola');

      // Updating with same lyric should not push a duplicate snapshot
      const historyCountBefore = useChartStore.getState().historyPast.length;
      useChartStore.getState().updateNoteLyric(note.id, 'hola');
      expect(useChartStore.getState().historyPast.length).toBe(historyCountBefore);

      // commitHistorySnapshot records snapshot cleanly
      useChartStore.getState().commitHistorySnapshot([]);
      expect(useChartStore.getState().historyPast.length).toBe(historyCountBefore + 1);
    });
  });

  describe('AI suggestions', () => {
    it('accepts all suggestions in a single undoable step and deduplicates', () => {
      useChartStore.setState({
        notes: [
          {
            id: 'existing-1',
            tick: 192,
            lane: 0,
            duration: 0,
            difficulty: 'expert',
            instrument: 'guitar',
            type: 'strum',
          },
        ],
        aiSuggestions: [
          { id: 's1', tick: 192, lane: 0, confidence: 0.9, reason: 'Dup' },
          { id: 's2', tick: 384, lane: 2, confidence: 0.88, reason: 'New', type: 'hopo' },
        ],
      });

      useChartStore.getState().acceptAllSuggestions();
      const notes = useChartStore.getState().notes;
      expect(notes).toHaveLength(2);
      expect(notes[1].type).toBe('hopo');
      expect(useChartStore.getState().aiSuggestions).toHaveLength(0);

      useChartStore.getState().undo();
      expect(useChartStore.getState().notes).toHaveLength(1);
    });
  });

  describe('importChartData', () => {
    it('loads parsed chart data and selects populated track when active track is empty', () => {
      useChartStore.getState().importChartData({
        notes: [
          {
            id: 'imp-1',
            tick: 192,
            lane: 2,
            duration: 0,
            difficulty: 'hard',
            instrument: 'bass',
            type: 'strum',
          },
        ],
        bpm: 155,
        ticksPerBeat: 192,
        metadata: { name: 'Imported Track' },
        lyricsText: 'uno dos',
      });

      const state = useChartStore.getState();
      expect(state.bpm).toBe(155);
      expect(state.metadata.name).toBe('Imported Track');
      expect(state.activeInstrument).toBe('bass');
      expect(state.activeDifficulty).toBe('hard');
      expect(state.lyricsText).toBe('uno dos');
      expect(state.notes).toHaveLength(1);
    });
  });
});
