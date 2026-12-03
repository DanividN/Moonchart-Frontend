import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useChartStore } from '../useChartStore';
import { audioEngine } from '../../core/audio/audioEngine';
import { loadDraftFromStorage, saveDraftToStorage } from '../../core/autosave';

vi.mock('../../core/audio/audioEngine', () => ({
  audioEngine: {
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    getCurrentTime: vi.fn(() => 0),
    getDuration: vi.fn(() => 0),
    getIsPlaying: vi.fn(() => false),
    setStemVolume: vi.fn(),
    setPlaybackRate: vi.fn(),
    setFile: vi.fn(),
    clearMedia: vi.fn(),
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

  it('starts a blank project and removes the old draft while preserving the account', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    try {
      const store = useChartStore.getState();
      const user = { id: 'user1', email: 'user@example.com', role: 'user', is_active: true };
      store.setAuthUser(user);
      store.setActiveCloudProject('old', 'Canción anterior');
      store.setAudioFile(new File(['audio'], 'anterior.wav'));
      store.addNote({ tick: 192, lane: 1, duration: 48 });
      store.setBpm(156);
      store.setProcessingJob('old-job', 'processing');
      store.setLyricsText('Letra anterior');
      store.addSection(0, 'Intro');
      store.setSuggestions([{ id: 'old', tick: 0, lane: 0, confidence: 1, reason: 'test' }]);
      const saved = store.exportProject();
      saveDraftToStorage(saved, Date.now(), user.id);
      const epoch = useChartStore.getState().sessionEpoch;

      store.newProject();
      expect(audioEngine.clearMedia).toHaveBeenCalled();
      expect(loadDraftFromStorage(user.id)).toBeNull();
      expect(useChartStore.getState()).toMatchObject({
        authUser: user, sessionEpoch: epoch + 1, songName: 'Sin título', metadata: { name: 'Sin título' },
        notes: [], aiSuggestions: [], sections: [], lyricsText: '', historyPast: [], historyFuture: [],
        bpm: 120, bpms: [{ tick: 0, bpm: 120 }], timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }],
        audioFile: null, activeCloudProjectId: null, processingJobId: null, currentTick: 0,
        isPlaying: false, hasUnsavedChanges: false,
      });
      store.undo();
      expect(useChartStore.getState().notes).toEqual([]);
      expect(store.loadProject(saved)).toBe(true);
      expect(useChartStore.getState().notes).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('isolates guest, A and B drafts and keeps the cloud target when A authenticates again', () => {
    const entries = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    });
    const a = { id: 'alice', email: 'a@example.com', role: 'user', is_active: true };
    const b = { ...a, id: 'bob', email: 'b@example.com' };
    const state = useChartStore.getState;
    try {
      state().restoreWorkspace(null, true);
      state().setLyricsText('Invitado');
      state().restoreWorkspace(a, false, true);
      state().setLyricsText('A privado');
      state().setActiveCloudProject('project-A', 'Proyecto A');
      const epoch = state().sessionEpoch;
      state().setAuthUser(null);
      state().restoreWorkspace(a);
      expect(state()).toMatchObject({ lyricsText: 'A privado', sessionEpoch: epoch, activeCloudProjectId: 'project-A' });
      state().restoreWorkspace(b);
      expect(state()).toMatchObject({ lyricsText: '', activeCloudProjectId: null, notes: [] });
      state().setLyricsText('B privado');
      state().restoreWorkspace(null);
      expect(state().lyricsText).toBe('Invitado');
      state().restoreWorkspace(a);
      expect(state()).toMatchObject({ lyricsText: 'A privado', activeCloudProjectId: 'project-A' });
      state().newProject();
      expect(loadDraftFromStorage(a.id)).toBeNull();
      expect(loadDraftFromStorage(b.id)?.projectJson).toContain('B privado');
    } finally {
      vi.unstubAllGlobals();
      useChartStore.setState(useChartStore.getInitialState());
    }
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

    it('marks generated and discarded suggestions for autosave on a saved project', () => {
      const state = useChartStore.getState();
      const suggestion = { id: 'preview', tick: 0, lane: 1, confidence: 0.9, reason: 'Transient' };
      state.markSaved();
      state.setSuggestions([suggestion]);
      expect(useChartStore.getState().hasUnsavedChanges).toBe(true);
      const savedProject = state.exportProject();
      expect(state.loadProject(savedProject)).toBe(true);
      expect(useChartStore.getState().aiSuggestions).toEqual([suggestion]);
      state.dismissAISuggestion(suggestion.id);
      expect(useChartStore.getState().hasUnsavedChanges).toBe(true);
      expect(JSON.parse(state.exportProject()).aiSuggestions).toEqual([]);
      state.loadProject(savedProject);
      state.clearSuggestions();
      expect(useChartStore.getState().hasUnsavedChanges).toBe(true);
      expect(JSON.parse(state.exportProject()).aiSuggestions).toEqual([]);
    });

    it('supports dismissAISuggestion, clearSuggestions, confidence filtering, and master asset caching', () => {
      const dummyFile = new File(['abc'], 'song.wav', { type: 'audio/wav' });
      useChartStore.getState().setMasterAsset(dummyFile, 'asset-123');
      expect(useChartStore.getState().masterAssetId).toBe('asset-123');

      useChartStore.setState({
        notes: [],
        aiSuggestions: [
          { id: 's1', tick: 0, lane: 0, confidence: 0.92, reason: 'Strong' },
          { id: 's2', tick: 192, lane: 1, confidence: 0.62, reason: 'Weak' },
          { id: 's3', tick: 384, lane: 2, confidence: 0.85, reason: 'Medium' },
        ],
      });

      useChartStore.getState().dismissAISuggestion('s3');
      expect(useChartStore.getState().aiSuggestions).toHaveLength(2);

      // Accept only >= 0.8 -> s1 accepted, s2 remains
      useChartStore.getState().acceptAllSuggestions(0.8);
      expect(useChartStore.getState().notes).toHaveLength(1);
      expect(useChartStore.getState().notes[0].tick).toBe(0);
      expect(useChartStore.getState().aiSuggestions).toHaveLength(1);
      expect(useChartStore.getState().aiSuggestions[0].id).toBe('s2');

      useChartStore.getState().clearSuggestions();
      expect(useChartStore.getState().aiSuggestions).toHaveLength(0);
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

  describe('playbackSpeed, metronome, clap, and unsaved tracking', () => {
    it('clamps playbackSpeed to [0.5, 1.5] and syncs audioEngine', () => {
      useChartStore.getState().setPlaybackSpeed(0.2);
      expect(useChartStore.getState().playbackSpeed).toBe(0.5);
      expect(audioEngine.setPlaybackRate).toHaveBeenCalledWith(0.5);

      useChartStore.getState().setPlaybackSpeed(2.0);
      expect(useChartStore.getState().playbackSpeed).toBe(1.5);
      expect(audioEngine.setPlaybackRate).toHaveBeenCalledWith(1.5);
    });

    it('toggles metronome/clap and tracks hasUnsavedChanges across edits and markSaved', () => {
      useChartStore.setState({
        metronomeEnabled: false,
        clapEnabled: false,
        hasUnsavedChanges: false,
      });

      useChartStore.getState().toggleMetronome();
      useChartStore.getState().toggleClap();
      expect(useChartStore.getState().metronomeEnabled).toBe(true);
      expect(useChartStore.getState().clapEnabled).toBe(true);

      useChartStore.getState().addNote({ tick: 0, lane: 0, duration: 0 });
      expect(useChartStore.getState().hasUnsavedChanges).toBe(true);

      useChartStore.getState().markSaved(9999);
      expect(useChartStore.getState().hasUnsavedChanges).toBe(false);
      expect(useChartStore.getState().lastSavedAt).toBe(9999);
    });
  });

  describe('auth and cloud project state', () => {
    it('updates authUser, activeCloudProject, and modal visibility', () => {
      const store = useChartStore.getState();
      store.setAuthUser({ id: 'u-1', email: 'chart@example.com', is_active: true, role: 'user' });
      store.setActiveCloudProject('proj-42', 'Master of Puppets');
      store.setAuthModalOpen(true);

      const state = useChartStore.getState();
      expect(state.authUser?.email).toBe('chart@example.com');
      expect(state.activeCloudProjectId).toBe('proj-42');
      expect(state.activeCloudProjectTitle).toBe('Master of Puppets');
      expect(state.isAuthModalOpen).toBe(true);

      store.setActiveCloudProject(null, null);
      store.setAuthUser(null);
      store.setAuthModalOpen(false);
      expect(useChartStore.getState().activeCloudProjectId).toBeNull();
      expect(useChartStore.getState().authUser).toBeNull();
    });

    it('manages timeSignatures and persists them across exportProject/loadProject', () => {
      const store = useChartStore.getState();
      store.addTimeSignatureChange(0, 3, 4);
      store.addTimeSignatureChange(1152, 6, 8);
      expect(useChartStore.getState().timeSignatures).toEqual([
        { tick: 0, numerator: 3, denominator: 4 },
        { tick: 1152, numerator: 6, denominator: 8 },
      ]);

      // Cannot delete initial tick 0 TS
      store.removeTimeSignatureChange(0);
      expect(useChartStore.getState().timeSignatures).toHaveLength(2);

      const exported = useChartStore.getState().exportProject();
      useChartStore.setState({ timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }] });
      expect(useChartStore.getState().loadProject(exported)).toBe(true);
      expect(useChartStore.getState().timeSignatures).toEqual([
        { tick: 0, numerator: 3, denominator: 4 },
        { tick: 1152, numerator: 6, denominator: 8 },
      ]);
    });

    it('supports Pro Drums cymbal coercion and toggleVocalPhraseMarker', () => {
      const store = useChartStore.getState();
      store.setActiveInstrument('drums');
      store.setActiveNoteType('cymbal');

      const snare = store.addNote({ tick: 192, lane: 1, duration: 0 });
      const crash = store.addNote({ tick: 384, lane: 4, duration: 0 });
      expect(snare.type).toBe('strum'); // Snare lane 1 cannot become a cymbal
      expect(crash.type).toBe('cymbal');

      store.setActiveInstrument('vocals');
      const voc = store.addNote({ tick: 576, lane: 0, duration: 96, lyric: 'Hola' });
      store.toggleVocalPhraseMarker(voc.id, 'phraseStart');
      store.toggleVocalPhraseMarker(voc.id, 'phraseEnd');
      const updated = useChartStore.getState().notes.find((n) => n.id === voc.id);
      expect(updated?.phraseStart).toBe(true);
      expect(updated?.phraseEnd).toBe(true);
    });

    it('manages sections, Playtest toggle, and generateDifficultiesFromExpert', () => {
      const store = useChartStore.getState();
      store.addSection(0, 'Intro');
      store.addSection(768, 'Chorus');
      expect(useChartStore.getState().sections).toEqual([
        { tick: 0, name: 'Intro' },
        { tick: 768, name: 'Chorus' },
      ]);

      store.togglePlaytestMode();
      expect(useChartStore.getState().isPlaytestMode).toBe(true);
      store.togglePlaytestMode();

      store.setActiveInstrument('guitar');
      store.setActiveDifficulty('expert');
      store.addNote({ tick: 0, lane: 4, duration: 0, type: 'tap' });
      store.addNote({ tick: 192, lane: 3, duration: 0, type: 'strum' });
      expect(store.generateDifficultiesFromExpert()).toBe(true);

      const allGuitar = useChartStore.getState().notes.filter((n) => n.instrument === 'guitar');
      expect(allGuitar.some((n) => n.difficulty === 'hard')).toBe(true);
      expect(allGuitar.some((n) => n.difficulty === 'medium')).toBe(true);
      expect(allGuitar.some((n) => n.difficulty === 'easy')).toBe(true);

      const saved = useChartStore.getState().exportProject();
      store.removeSection(768);
      expect(useChartStore.getState().sections).toHaveLength(1);
      expect(useChartStore.getState().loadProject(saved)).toBe(true);
      expect(useChartStore.getState().sections).toHaveLength(2);
    });

    it('clears previous cloud project, audio, and job state on loadProject and importChartData', () => {
      const dummyAudio = new File(['wav'], 'old_song.wav', { type: 'audio/wav' });
      useChartStore.setState({
        activeCloudProjectId: 'cloud-project-A',
        activeCloudProjectTitle: 'Cloud Song A',
        audioFile: dummyAudio,
        masterAssetId: 'asset-A',
        masterAssetFile: dummyAudio,
        processingJobId: 'job-A',
        processingStatus: 'completed',
        isStemsLoaded: true,
        isPlaying: true,
      });

      // Loading a local 0-note project preserves BPM/TimeSignatures/Sections and clears old cloud/audio state
      const localDraft = JSON.stringify({
        version: '1.3',
        notes: [],
        bpms: [{ tick: 0, bpm: 142 }],
        timeSignatures: [{ tick: 0, numerator: 3, denominator: 4 }],
        sections: [{ tick: 0, name: 'Intro' }],
        metadata: {
          name: 'Local B',
          artist: 'Artist B',
          album: 'Album B',
          charter: 'Tester',
          year: '2026',
          genre: 'Pop',
          diff_guitar: 2,
          diff_bass: 2,
          diff_drums: 2,
          diff_vocals: 1,
          diff_band: 2,
        },
      });

      expect(useChartStore.getState().loadProject(localDraft)).toBe(true);
      const afterLoad = useChartStore.getState();
      expect(afterLoad.activeCloudProjectId).toBeNull();
      expect(afterLoad.activeCloudProjectTitle).toBeNull();
      expect(afterLoad.audioFile).toBeNull();
      expect(afterLoad.masterAssetId).toBeNull();
      expect(afterLoad.processingJobId).toBeNull();
      expect(afterLoad.isStemsLoaded).toBe(false);
      expect(afterLoad.isPlaying).toBe(false);
      expect(afterLoad.bpm).toBe(142);
      expect(afterLoad.sections).toEqual([{ tick: 0, name: 'Intro' }]);

      // Re-attach cloud/audio state and verify importChartData also resets it cleanly
      useChartStore.setState({
        activeCloudProjectId: 'cloud-project-A',
        audioFile: dummyAudio,
        processingJobId: 'job-A',
      });
      useChartStore.getState().importChartData({
        notes: [],
        bpm: 128,
        ticksPerBeat: 192,
        metadata: { name: 'Imported Chart' },
        lyricsText: '',
      });
      expect(useChartStore.getState().activeCloudProjectId).toBeNull();
      expect(useChartStore.getState().audioFile).toBeNull();
      expect(useChartStore.getState().processingJobId).toBeNull();
      expect(audioEngine.clearMedia).toHaveBeenCalled();

      // Mutations on 0-note charts mark hasUnsavedChanges so autosave preserves pre-note work
      useChartStore.setState({ hasUnsavedChanges: false });
      useChartStore.getState().addTimeSignatureChange(576, 6, 8);
      expect(useChartStore.getState().hasUnsavedChanges).toBe(true);
      useChartStore.setState({ hasUnsavedChanges: false });
      useChartStore.getState().addSection(192, 'Verse');
      expect(useChartStore.getState().hasUnsavedChanges).toBe(true);
      useChartStore.setState({ hasUnsavedChanges: false });
      useChartStore.getState().setQuantization(32);
      expect(useChartStore.getState().quantization).toBe(32);
      expect(useChartStore.getState().hasUnsavedChanges).toBe(true);
    });

    it('clears previous aiSuggestions and bumps sessionEpoch on importChartData, loadProject, and setAudioFile', () => {
      const initialEpoch = useChartStore.getState().sessionEpoch;

      useChartStore.setState({
        aiSuggestions: [
          {
            id: 'sug-1',
            tick: 192,
            lane: 1,
            confidence: 0.9,
            reason: 'Onset peak',
            duration: 0,
          },
        ],
      });

      useChartStore.getState().importChartData({
        notes: [],
        bpm: 140,
        bpms: [{ tick: 0, bpm: 140 }],
        timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }],
        sections: [],
        ticksPerBeat: 192,
        metadata: { name: 'Song B', artist: 'Artist B', charter: 'Charter' },
        lyricsText: '',
      });

      expect(useChartStore.getState().aiSuggestions).toEqual([]);
      const afterImportEpoch = useChartStore.getState().sessionEpoch;
      expect(afterImportEpoch).toBeGreaterThan(initialEpoch);

      useChartStore.getState().setAudioFile(new File(['audio'], 'song-b.mp3', { type: 'audio/mpeg' }));
      const afterAudioEpoch = useChartStore.getState().sessionEpoch;
      expect(afterAudioEpoch).toBeGreaterThan(afterImportEpoch);

      const exported = useChartStore.getState().exportProject();
      expect(useChartStore.getState().loadProject(exported)).toBe(true);
      expect(useChartStore.getState().sessionEpoch).toBeGreaterThan(afterAudioEpoch);
    });

    it('persists and restores a 0-note draft including quantization 32 via autosave storage', () => {
      const storage = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      });

      const store = useChartStore.getState();
      store.setSongName('Draft Without Notes');
      store.setBpm(132);
      store.addTimeSignatureChange(0, 3, 4);
      store.addSection(0, 'Intro');
      store.setQuantization(32);

      const exported = useChartStore.getState().exportProject();
      expect(saveDraftToStorage(exported, 987654)).toBe(true);

      // Reset editor to different state before restoring draft
      useChartStore.getState().importChartData({
        notes: [],
        bpm: 120,
        bpms: [{ tick: 0, bpm: 120 }],
        timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }],
        sections: [],
        ticksPerBeat: 192,
        metadata: { name: 'Clean Slate', artist: 'None', charter: 'None' },
        lyricsText: '',
      });

      const loaded = loadDraftFromStorage();
      expect(loaded).not.toBeNull();
      expect(useChartStore.getState().loadProject(loaded!.projectJson)).toBe(true);

      const restored = useChartStore.getState();
      expect(restored.songName).toBe('Draft Without Notes');
      expect(restored.quantization).toBe(32);
      expect(restored.bpms[0].bpm).toBe(132);
      expect(restored.timeSignatures).toContainEqual({ tick: 0, numerator: 3, denominator: 4 });
      expect(restored.sections).toContainEqual({ tick: 0, name: 'Intro' });
      vi.unstubAllGlobals();
    });
  });
});
