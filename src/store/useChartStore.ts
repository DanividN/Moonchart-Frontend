import { create } from 'zustand';
import { audioEngine } from '../core/audio/audioEngine';
import { clearDraftFromStorage, isDraftTemporary, loadDraftFromStorage, saveDraftToStorage } from '../core/autosave';
import type { AuthUser } from '../core/api';
import type { ChartSection } from '../core/chartExporter';
import { generateLowerDifficulties } from '../core/chartHelpers';
import type { ParsedChartData } from '../core/chartImporter';
import type { ParseResult } from '../core/parser/chartParser';
import {
  BPMChange,
  TimeSignatureChange,
  tickToSeconds,
  normalizeBPMs,
  normalizeTimeSignatures,
} from '../core/utils/timeUtils';

export interface Note {
  id: string;
  tick: number;
  lane: number;
  duration: number;
  difficulty: 'easy' | 'medium' | 'hard' | 'expert';
  instrument: 'guitar' | 'bass' | 'drums' | 'vocals';
  type?: 'strum' | 'hopo' | 'tap' | 'open' | 'kick_pedal' | 'cymbal' | 'star_power' | 'solo';
  vocalPitch?: number | null;
  lyric?: string;
  phraseStart?: boolean;
  phraseEnd?: boolean;
}

export interface AISuggestion {
  id: string;
  tick: number;
  lane: number;
  confidence: number;
  reason: string;
  duration?: number;
  type?: 'strum' | 'hopo' | 'tap' | 'open' | 'kick_pedal' | 'cymbal' | 'star_power' | 'solo';
  vocalPitch?: number | null;
  lyric?: string;
  phraseStart?: boolean;
  phraseEnd?: boolean;
}

export interface ValidationWarning {
  id: string;
  tick: number;
  message: string;
  severity: 'info' | 'warning' | 'error';
}

interface ChartState {
  harmonyMidi?: string;
  // --- Core Song / Chart Data ---
  notes: Note[];
  bpm: number;
  bpms: BPMChange[];
  timeSignatures: TimeSignatureChange[];
  sections: ChartSection[];
  ticksPerBeat: number; // Defaults to 192 ticks per beat
  songName: string;
  audioFile: File | null;
  
  
  // --- Editor State ---
  isPlaying: boolean;
  isPlaytestMode: boolean;
  currentTick: number;
  zoomX: number; // pitch spacing / lane width zoom
  zoomY: number; // horizontal grid height / tick density zoom
  quantization: number; // 4 (1/4 beat), 8 (1/8 beat), 16, 32, 64 etc.
  selectedTool: 'select' | 'pencil' | 'eraser';
  activeInstrument: 'guitar' | 'bass' | 'drums' | 'vocals';
  activeDifficulty: 'easy' | 'medium' | 'hard' | 'expert';
  snapToGrid: boolean;
  activeNoteType: 'strum' | 'hopo' | 'tap' | 'open' | 'kick_pedal' | 'cymbal' | 'star_power' | 'solo';
  activeSustainDuration: number;
  
  // Custom Assets
  coverFile: File | null;
  videoFile: File | null;
  

  // --- Audio Parameters ---
  playbackSpeed: number; // 0.5 to 1.5
  metronomeEnabled: boolean;
  clapEnabled: boolean;
  hasUnsavedChanges: boolean;
  lastSavedAt: number | null;
  songVolume: number;
  guitarVolume: number;
  bassVolume: number;
  drumsVolume: number;
  vocalsVolume: number;
  backingVolume: number;
  isStemsLoaded: boolean;
  sessionEpoch: number;
  processingJobId: string | null;
  processingStatus: 'idle' | 'processing' | 'completed' | 'failed';
  masterAssetId: string | null;
  masterAssetFile: File | null;
  authUser: AuthUser | null;
  draftOwner: string | null;
  authNotice: string;
  draftStorageFailed: boolean;
  lastDraft: { json: string; projectId: string | null; title: string | null } | null;
  restoreWorkspace: (user: AuthUser | null, initial?: boolean, copyGuest?: boolean) => void;
  persistDraft: () => boolean;
  activeCloudProjectId: string | null;
  activeCloudProjectTitle: string | null;
  isAuthModalOpen: boolean;

  metadata: {
    name: string;
    artist: string;
    album: string;
    charter: string;
    year: string;
    genre: string;
    diff_guitar: number;
    diff_bass: number;
    diff_drums: number;
    diff_vocals: number;
    diff_band: number;
    offset?: number;
  };

  // --- AI Co-pilot State ---
  aiSuggestions: AISuggestion[];
  validationWarnings: ValidationWarning[];
  lyricsText: string;

  // --- Undo/Redo Engine History Queues ---
  historyPast: Note[][];
  historyFuture: Note[][];

  // --- Actions ---
  togglePlay: () => void;
  togglePlaytestMode: () => void;
  setPlaybackSpeed: (speed: number) => void;
  toggleMetronome: () => void;
  toggleClap: () => void;
  markSaved: (timestamp?: number) => void;
  setBpm: (bpm: number) => void;
  setCurrentTick: (tick: number) => void;
  setZoomX: (val: number) => void;
  setZoomY: (val: number) => void;
  setQuantization: (val: number) => void;
  setSelectedTool: (tool: 'select' | 'pencil' | 'eraser') => void;
  setActiveInstrument: (inst: 'guitar' | 'bass' | 'drums' | 'vocals') => void;
  setActiveDifficulty: (diff: 'easy' | 'medium' | 'hard' | 'expert') => void;
  setSnapToGrid: (snap: boolean) => void;
  setStemVolume: (stem: 'song' | 'guitar' | 'bass' | 'drums' | 'vocals' | 'backing', vol: number) => void;
  setSongName: (name: string) => void;
  setAudioFile: (file: File | null) => void;
  setActiveNoteType: (type: 'strum' | 'hopo' | 'tap' | 'open' | 'kick_pedal' | 'cymbal' | 'star_power' | 'solo') => void;
  setActiveSustainDuration: (dur: number) => void;
  addBPMChange: (tick: number, bpm: number) => void;
  removeBPMChange: (tick: number) => void;
  updateBPMChange: (tick: number, bpm: number) => void;
  addTimeSignatureChange: (tick: number, numerator: number, denominator: number) => void;
  removeTimeSignatureChange: (tick: number) => void;
  setBaseTimeSignature: (numerator: number, denominator: number) => void;
  addSection: (tick: number, name: string) => void;
  removeSection: (tick: number) => void;
  generateDifficultiesFromExpert: () => boolean;
  updateNoteDuration: (id: string, duration: number) => void;
  updateMetadata: (meta: Partial<ChartState['metadata']>) => void;
  setLyricsText: (text: string) => void;
  updateNoteLyric: (id: string, lyric: string) => void;
  toggleVocalPhraseMarker: (id: string, field: 'phraseStart' | 'phraseEnd') => void;
  
  setCoverFile: (file: File | null) => void;
  setVideoFile: (file: File | null) => void;
  
  
  
  
  // Note mutations with History
  addNote: (note: Omit<Note, 'id' | 'difficulty' | 'instrument'>) => Note;
  removeNote: (id: string) => void;
  clearNotes: () => void;
  loadNotes: (notes: Note[]) => void;
  importChartData: (data: ParsedChartData | ParseResult) => void;
  
  // History Control
  undo: () => void;
  redo: () => void;
  pushHistory: () => void;
  commitHistorySnapshot: (snapshot: Note[]) => void;

  // AI Pipeline Actions
  setProcessingJob: (jobId: string | null, status: 'idle' | 'processing' | 'completed' | 'failed') => void;
  setMasterAsset: (file: File, assetId: string) => void;
  setSuggestions: (suggestions: AISuggestion[]) => void;
  setWarnings: (warnings: ValidationWarning[]) => void;
  acceptAISuggestion: (id: string) => void;
  dismissAISuggestion: (id: string) => void;
  clearSuggestions: () => void;
  acceptAllSuggestions: (minConfidence?: number) => void;
  
  // Cloud & Auth Actions
  setAuthUser: (user: AuthUser | null) => void;
  setActiveCloudProject: (id: string | null, title?: string | null) => void;
  setAuthModalOpen: (open: boolean) => void;

  // Project Save/Load
  newProject: () => void;
  exportProject: () => string;
  loadProject: (jsonStr: string) => boolean;
  loadStemFile: (stem: string, file: File) => void;
}

const RESET_SESSION_MEDIA_STATE = {
  audioFile: null,
  masterAssetId: null,
  masterAssetFile: null,
  processingJobId: null,
  processingStatus: 'idle' as const,
  isStemsLoaded: false,
  activeCloudProjectId: null,
  activeCloudProjectTitle: null,
  coverFile: null,
  videoFile: null,
  isPlaying: false,
  currentTick: 0,
};

const UNTITLED = 'Sin título';

export const useChartStore = create<ChartState>((set, get, api) => ({
  notes: [],
  harmonyMidi: undefined,
  bpm: 120,
  bpms: [{ tick: 0, bpm: 120 }],
  timeSignatures: [{ tick: 0, numerator: 4, denominator: 4 }],
  sections: [],
  ticksPerBeat: 192,
  songName: UNTITLED,
  audioFile: null,
  metadata: {
    name: UNTITLED,
    artist: 'Unknown Artist',
    album: 'Unknown Album',
    charter: 'Mooncharts Pro',
    year: '2026',
    genre: 'Rock',
    diff_guitar: 3,
    diff_bass: 2,
    diff_drums: 4,
    diff_vocals: 1,
    diff_band: 3,
    offset: 0
  },
  

  isPlaying: false,
  isPlaytestMode: false,
  currentTick: 0,
  zoomX: 1,
  zoomY: 1,
  quantization: 16, // Default to 1/16 notes
  selectedTool: 'pencil',
  activeInstrument: 'guitar',
  activeDifficulty: 'expert',
  snapToGrid: true,
  activeNoteType: 'strum',
  activeSustainDuration: 0, // Default to single hit (0 ticks)
  coverFile: null,
  videoFile: null,
  

  playbackSpeed: 1.0,
  metronomeEnabled: false,
  clapEnabled: false,
  hasUnsavedChanges: false,
  lastSavedAt: null,
  songVolume: 0.8,
  guitarVolume: 0.8,
  bassVolume: 0.8,
  drumsVolume: 0.8,
  vocalsVolume: 0.8,
  backingVolume: 0.8,
  isStemsLoaded: false,
  sessionEpoch: 0,
  processingJobId: null,
  processingStatus: 'idle',
  masterAssetId: null,
  masterAssetFile: null,
  authUser: null,
  draftOwner: null,
  authNotice: '',
  draftStorageFailed: false,
  lastDraft: null,
  activeCloudProjectId: null,
  activeCloudProjectTitle: null,
  isAuthModalOpen: false,

  aiSuggestions: [],
  validationWarnings: [],
  lyricsText: '',

  historyPast: [],
  historyFuture: [],

  setPlaybackSpeed: (speed) => {
    if (!Number.isFinite(speed)) return;
    const clamped = Math.max(0.5, Math.min(1.5, Math.round(speed * 100) / 100));
    audioEngine.setPlaybackRate(clamped);
    set({ playbackSpeed: clamped });
  },
  toggleMetronome: () => set((state) => ({ metronomeEnabled: !state.metronomeEnabled })),
  toggleClap: () => set((state) => ({ clapEnabled: !state.clapEnabled })),
  markSaved: (timestamp = Date.now()) => set({ hasUnsavedChanges: false, lastSavedAt: timestamp }),
  setZoomX: (val) => set({ zoomX: Math.max(0.5, Math.min(2.5, val)) }),
  setZoomY: (val) => set({ zoomY: Math.max(0.2, Math.min(6.0, val)) }),
  setBpm: (val) => {
    if (!Number.isFinite(val)) return;
    const clamped = Math.max(20, Math.min(400, Math.round(val * 10) / 10));
    set((state) => {
      const nextBpms = normalizeBPMs([
        { tick: 0, bpm: clamped },
        ...state.bpms.filter((b) => b.tick !== 0),
      ]);
      return { bpm: clamped, bpms: nextBpms, hasUnsavedChanges: true };
    });
  },
  setQuantization: (val) => set({ quantization: val, hasUnsavedChanges: true }),
  setSelectedTool: (tool) => set({ selectedTool: tool }),
  setActiveInstrument: (inst) => set({ activeInstrument: inst }),
  setActiveDifficulty: (diff) => set({ activeDifficulty: diff }),
  setSnapToGrid: (snap) => set({ snapToGrid: snap }),
  setSongName: (name) => set({ songName: name, hasUnsavedChanges: true }),
  setLyricsText: (text) => set({ lyricsText: text, hasUnsavedChanges: true }),
  updateNoteLyric: (id, lyric) => {
    const existing = get().notes.find(n => n.id === id);
    if (!existing || existing.lyric === lyric) return;
    get().pushHistory();
    set((state) => ({ notes: state.notes.map(n => n.id === id ? { ...n, lyric } : n), hasUnsavedChanges: true }));
  },
  toggleVocalPhraseMarker: (id, field) => {
    const existing = get().notes.find((n) => n.id === id);
    if (!existing) return;
    get().pushHistory();
    set((state) => ({
      notes: state.notes.map((n) =>
        n.id === id ? { ...n, [field]: !n[field] } : n
      ),
      hasUnsavedChanges: true,
    }));
  },
  setAudioFile: (file) => {
    const cleanName = file ? file.name.replace(/\.[^/.]+$/, "") : UNTITLED;
    set((state) => ({ 
      audioFile: file, 
      songName: file ? file.name : UNTITLED,
      masterAssetId: null,
      masterAssetFile: null,
      processingJobId: null,
      processingStatus: 'idle',
      isStemsLoaded: false,
      aiSuggestions: [],
      sessionEpoch: state.sessionEpoch + 1,
      metadata: { ...state.metadata, name: cleanName },
      hasUnsavedChanges: true,
    }));
    if (file) {
      audioEngine.setFile(file);
    } else {
      audioEngine.clearMedia?.();
    }
  },
  updateMetadata: (meta) => set((state) => ({ metadata: { ...state.metadata, ...meta }, hasUnsavedChanges: true })),
  addBPMChange: (tick, bpm) => set((state) => {
    if (!Number.isFinite(bpm)) return state;
    const clampedBpm = Math.max(20, Math.min(400, Math.round(bpm * 10) / 10));
    const newBpms = state.bpms.filter(b => b.tick !== tick);
    newBpms.push({ tick: Math.max(0, tick), bpm: clampedBpm });
    const normalized = normalizeBPMs(newBpms);
    return { bpms: normalized, bpm: normalized[0].bpm, hasUnsavedChanges: true };
  }),
  removeBPMChange: (tick) => set((state) => {
    if (tick === 0) return state; // No eliminar el BPM inicial
    const nextBpms = state.bpms.filter(b => b.tick !== tick);
    return { bpms: nextBpms, bpm: nextBpms[0]?.bpm ?? state.bpm, hasUnsavedChanges: true };
  }),
  updateBPMChange: (tick, bpm) => set((state) => {
    if (!Number.isFinite(bpm)) return state;
    const clampedBpm = Math.max(20, Math.min(400, Math.round(bpm * 10) / 10));
    const nextBpms = state.bpms.map(b => b.tick === tick ? { ...b, bpm: clampedBpm } : b);
    return { bpms: nextBpms, bpm: nextBpms[0]?.bpm ?? state.bpm, hasUnsavedChanges: true };
  }),
  addTimeSignatureChange: (tick, numerator, denominator) => set((state) => {
    const safeTick = Math.max(0, Math.round(tick));
    const nextTS = normalizeTimeSignatures([
      ...state.timeSignatures.filter((t) => t.tick !== safeTick),
      { tick: safeTick, numerator, denominator },
    ]);
    return { timeSignatures: nextTS, hasUnsavedChanges: true };
  }),
  removeTimeSignatureChange: (tick) => set((state) => {
    if (tick === 0) return state;
    const nextTS = normalizeTimeSignatures(state.timeSignatures.filter((t) => t.tick !== tick));
    return { timeSignatures: nextTS, hasUnsavedChanges: true };
  }),
  setBaseTimeSignature: (numerator, denominator) => set((state) => {
    const nextTS = normalizeTimeSignatures([
      { tick: 0, numerator, denominator },
      ...state.timeSignatures.filter((t) => t.tick !== 0),
    ]);
    return { timeSignatures: nextTS, hasUnsavedChanges: true };
  }),
  addSection: (tick, name) => set((state) => {
    const cleanName = name.trim();
    if (!cleanName) return state;
    const safeTick = Math.max(0, Math.round(tick));
    const nextSections = [
      ...state.sections.filter((s) => s.tick !== safeTick),
      { tick: safeTick, name: cleanName },
    ].sort((a, b) => a.tick - b.tick);
    return { sections: nextSections, hasUnsavedChanges: true };
  }),
  removeSection: (tick) => set((state) => ({
    sections: state.sections.filter((s) => s.tick !== tick),
    hasUnsavedChanges: true,
  })),
  generateDifficultiesFromExpert: () => {
    const { notes, activeInstrument, ticksPerBeat } = get();
    if (activeInstrument === 'vocals') return false;
    const hasExpert = notes.some((n) => n.instrument === activeInstrument && n.difficulty === 'expert');
    if (!hasExpert) return false;
    get().pushHistory();
    const nextNotes = generateLowerDifficulties(notes, activeInstrument, ticksPerBeat);
    set({ notes: nextNotes, hasUnsavedChanges: true });
    return true;
  },
  togglePlaytestMode: () => set((state) => ({ isPlaytestMode: !state.isPlaytestMode })),
  setActiveNoteType: (type) => set({ activeNoteType: type }),
  setActiveSustainDuration: (dur) => set({ activeSustainDuration: dur }),
  setCoverFile: (file) => set({ coverFile: file }),
  setVideoFile: (file) => set({ videoFile: file }),
  updateNoteDuration: (id, duration) => set((state) => ({
    notes: state.notes.map(n => {
      if (n.id === id) {
        return { ...n, duration: Math.max(0, duration) };
      }
      return n;
    })
  })),
  
  
  
  togglePlay: () => {
    const isPlaying = !get().isPlaying;
    set({ isPlaying });
    const state = get();
    const chartSeconds = tickToSeconds(state.currentTick, state.bpms, state.ticksPerBeat);
    const audioOffset = state.metadata.offset || 0;
    
    if (isPlaying) {
      if (chartSeconds >= audioOffset) {
         audioEngine.seek(chartSeconds - audioOffset);
         audioEngine.play();
      }
    } else {
      audioEngine.pause();
    }
  },

  setCurrentTick: (tick) => {
    const nextTick = Math.max(0, Math.floor(tick));
    set({ currentTick: nextTick });
    
    // Synchronize audio playhead
    const { bpms, ticksPerBeat, metadata } = get();
    const chartSeconds = tickToSeconds(nextTick, bpms, ticksPerBeat);
    const audioOffset = metadata.offset || 0;
    const targetAudioSeconds = chartSeconds - audioOffset;

    if (targetAudioSeconds >= 0) {
      const currentAudioTime = audioEngine.getCurrentTime();
      if (Math.abs(currentAudioTime - targetAudioSeconds) > 0.08) {
        audioEngine.seek(targetAudioSeconds);
      }
    } else {
      // If we manually seeked backwards into the silent zone, make sure audio stops
      if (audioEngine.getIsPlaying()) {
        audioEngine.pause();
      }
    }
  },
  
  

  setStemVolume: (stem, vol) => set(() => {
    const key = `${stem}Volume` as const;
    const clamped = Math.max(0, Math.min(1, vol));
    audioEngine.setStemVolume(stem, clamped);
    return { [key]: clamped } as Partial<ChartState>;
  }),

  // --- Note Operations with History tracking ---
  pushHistory: () => {
    const { notes, historyPast } = get();
    // Deep clone the notes array and cap history stack size
    const cloned = JSON.parse(JSON.stringify(notes)) as Note[];
    const MAX_HISTORY = 100;
    set({
      historyPast: [...historyPast, cloned].slice(-MAX_HISTORY),
      historyFuture: [], // Clear redo stack on new structural changes
      hasUnsavedChanges: true,
    });
  },

  commitHistorySnapshot: (snapshot) => {
    const MAX_HISTORY = 100;
    set((state) => ({
      historyPast: [...state.historyPast, snapshot].slice(-MAX_HISTORY),
      historyFuture: [],
      hasUnsavedChanges: true,
    }));
  },

  addNote: (noteData) => {
    get().pushHistory();
    const inst = get().activeInstrument;
    const currType = get().activeNoteType;
    const isPhrase = currType === 'star_power' || currType === 'solo';
    const defaultNoteType: Note['type'] =
      inst === 'drums'
        ? isPhrase
          ? currType
          : noteData.lane === 0
            ? 'kick_pedal'
            : currType === 'cymbal' && noteData.lane >= 2 && noteData.lane <= 4
              ? 'cymbal'
              : 'strum'
        : currType;
    const noteType = noteData.type ?? defaultNoteType;

    const newNote: Note = {
      ...noteData,
      id: `note-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      difficulty: get().activeDifficulty,
      instrument: get().activeInstrument,
      duration: noteData.duration !== undefined ? noteData.duration : 0,
      type: noteType
    };

    // Filter duplicates on same tick & lane. Also enforce mutual exclusion between Open Notes (lane 7) and standard/fretted notes on the exact same tick!
    const filtered = get().notes.filter(n => {
      if (n.tick !== newNote.tick || n.difficulty !== newNote.difficulty || n.instrument !== newNote.instrument) {
        return true;
      }
      if (newNote.lane === 7) {
        return false;
      }
      if (n.lane === 7) {
        return false;
      }
      return n.lane !== newNote.lane;
    });

    set({ notes: [...filtered, newNote] });
    return newNote;
  },

  removeNote: (id) => {
    get().pushHistory();
    set({ notes: get().notes.filter(n => n.id !== id) });
  },

  clearNotes: () => {
    get().pushHistory();
    set({ notes: [] });
  },

  loadNotes: (notes) => {
    set({ notes, historyPast: [], historyFuture: [], hasUnsavedChanges: false });
  },

  importChartData: (data) => {
    audioEngine.clearMedia?.();
    set((state) => {
      const hasCurrentTrackNotes = data.notes.some(
        (n) => n.instrument === state.activeInstrument && n.difficulty === state.activeDifficulty
      );
      const fallbackNote = !hasCurrentTrackNotes && data.notes.length > 0 ? data.notes[0] : null;
      const incomingTicksPerBeat =
        'ticksPerBeat' in data && data.ticksPerBeat > 0
          ? data.ticksPerBeat
          : ('resolution' in data && data.resolution > 0 ? data.resolution : state.ticksPerBeat);

      const rawBpms = 'bpms' in data && Array.isArray(data.bpms) && data.bpms.length > 0
        ? data.bpms
        : [{ tick: 0, bpm: 'bpm' in data && Number.isFinite(data.bpm) && data.bpm > 0 ? data.bpm : state.bpm }];
      const clampedBpms = normalizeBPMs(
        rawBpms.map((b) => ({
          tick: Math.max(0, b.tick),
          bpm: Number.isFinite(b.bpm) && b.bpm > 0
            ? Math.max(20, Math.min(400, Math.round(b.bpm * 10) / 10))
            : state.bpm,
        }))
      );

      const incomingLyrics = 'lyricsText' in data && typeof data.lyricsText === 'string'
        ? data.lyricsText
        : state.lyricsText;

      const incomingTimeSignatures = normalizeTimeSignatures(
        'timeSignatures' in data && Array.isArray(data.timeSignatures) && data.timeSignatures.length > 0
          ? data.timeSignatures
          : [{ tick: 0, numerator: 4, denominator: 4 }]
      );
      const incomingSections =
        'sections' in data && Array.isArray(data.sections)
          ? [...data.sections].sort((a, b) => a.tick - b.tick)
          : [];

      return {
        ...RESET_SESSION_MEDIA_STATE,
        sessionEpoch: state.sessionEpoch + 1,
        notes: data.notes,
        harmonyMidi: 'harmonyMidi' in data ? data.harmonyMidi : undefined,
        bpm: clampedBpms[0].bpm,
        bpms: clampedBpms,
        timeSignatures: incomingTimeSignatures,
        sections: incomingSections,
        ticksPerBeat: incomingTicksPerBeat,
        metadata: { ...state.metadata, ...data.metadata },
        lyricsText: incomingLyrics,
        activeInstrument: fallbackNote ? fallbackNote.instrument : state.activeInstrument,
        activeDifficulty: fallbackNote ? fallbackNote.difficulty : state.activeDifficulty,
        aiSuggestions: [],
        validationWarnings: [],
        historyPast: [],
        historyFuture: [],
        hasUnsavedChanges: false,
      };
    });
  },

  // --- History Controls ---
  undo: () => {
    const { historyPast, historyFuture, notes } = get();
    if (historyPast.length === 0) return;

    const previous = historyPast[historyPast.length - 1];
    const newPast = historyPast.slice(0, historyPast.length - 1);
    
    set({
      notes: previous,
      historyPast: newPast,
      historyFuture: [notes, ...historyFuture]
    });
  },

  redo: () => {
    const { historyPast, historyFuture, notes } = get();
    if (historyFuture.length === 0) return;

    const next = historyFuture[0];
    const newFuture = historyFuture.slice(1);

    set({
      notes: next,
      historyPast: [...historyPast, notes],
      historyFuture: newFuture
    });
  },

  // --- AI Actions ---
  setProcessingJob: (jobId, status) => set({ processingJobId: jobId, processingStatus: status }),
  setMasterAsset: (file, assetId) => set({ masterAssetFile: file, masterAssetId: assetId }),
  setSuggestions: (suggestions) => set({ aiSuggestions: suggestions, hasUnsavedChanges: true }),
  setWarnings: (warnings) => set({ validationWarnings: warnings }),
  dismissAISuggestion: (id) =>
    set((state) => ({
      aiSuggestions: state.aiSuggestions.filter((s) => s.id !== id),
      hasUnsavedChanges: true,
    })),
  clearSuggestions: () => set({ aiSuggestions: [], hasUnsavedChanges: true }),
  acceptAISuggestion: (id) => {
    const suggestion = get().aiSuggestions.find(s => s.id === id);
    if (!suggestion) return;

    let lyricText = undefined;
    if (get().activeInstrument === 'vocals') {
      const words = get().lyricsText.trim().split(/\s+/).filter(Boolean);
      if (suggestion.lyric && suggestion.lyric.trim()) {
        lyricText = suggestion.lyric.trim();
      } else if (suggestion.vocalPitch !== undefined) {
        lyricText = undefined;
      } else if (words.length > 0) {
        const existingVocNotes = get().notes.filter(n => n.instrument === 'vocals' && n.difficulty === get().activeDifficulty);
        lyricText = words[existingVocNotes.length % words.length];
      } else {
        lyricText = 'la';
      }
    }

    // Add note
    get().addNote({
      tick: suggestion.tick,
      lane: suggestion.lane,
      duration: suggestion.duration || 0,
      type: suggestion.type || (get().activeInstrument === 'drums' && suggestion.lane === 0 ? 'kick_pedal' : get().activeNoteType),
      lyric: lyricText,
      vocalPitch: suggestion.vocalPitch,
      phraseStart: suggestion.phraseStart,
      phraseEnd: suggestion.phraseEnd,
    });

    // Remove from suggestions
    set({
      aiSuggestions: get().aiSuggestions.filter(s => s.id !== id)
    });
  },
  acceptAllSuggestions: (minConfidence = 0) => {
    const { aiSuggestions, activeDifficulty, activeInstrument, notes, lyricsText } = get();
    const toAccept = aiSuggestions.filter((s) => s.confidence >= minConfidence);
    if (toAccept.length === 0) return;

    // Push history once to support a single Undo operation!
    get().pushHistory();

    const noteType = activeInstrument === 'vocals' ? undefined : (activeInstrument === 'drums' ? 'strum' : get().activeNoteType);
    const words = activeInstrument === 'vocals' ? lyricsText.trim().split(/\s+/).filter(Boolean) : [];

    const newNotes = toAccept.map((sug, idx) => {
      const isKick = activeInstrument === 'drums' && sug.lane === 0;
      const type: Note['type'] = sug.type || (isKick ? 'kick_pedal' : (activeInstrument === 'drums' ? 'strum' : noteType));
      
      let lyricText = undefined;
      if (activeInstrument === 'vocals') {
        if (sug.lyric && sug.lyric.trim()) {
          lyricText = sug.lyric.trim();
        } else if (sug.vocalPitch !== undefined) {
          lyricText = undefined;
        } else if (words.length > 0) {
          lyricText = words[idx % words.length];
        } else {
          lyricText = 'la';
        }
      }

      return {
        id: `note-${Date.now()}-${Math.random().toString(36).substr(2, 9)}-${sug.tick}`,
        tick: sug.tick,
        lane: sug.lane,
        duration: sug.duration || 0,
        difficulty: activeDifficulty,
        instrument: activeInstrument,
        type,
        lyric: lyricText,
        vocalPitch: sug.vocalPitch,
        phraseStart: sug.phraseStart,
        phraseEnd: sug.phraseEnd,
      };
    });

    // Merge notes, filtering out duplicates and Open Note mutual exclusion
    const mergedNotes = [...notes];

    newNotes.forEach((newNote) => {
      const hasDup = mergedNotes.some(n =>
        n.tick === newNote.tick &&
        n.difficulty === newNote.difficulty &&
        n.instrument === newNote.instrument &&
        (n.lane === newNote.lane || n.lane === 7 || newNote.lane === 7)
      );
      if (!hasDup) {
        mergedNotes.push(newNote);
      }
    });

    const acceptedIds = new Set(toAccept.map((s) => s.id));
    set({
      notes: mergedNotes,
      aiSuggestions: aiSuggestions.filter((s) => !acceptedIds.has(s.id))
    });
  },

  // --- Cloud & Auth Actions ---
  persistDraft: () => {
    const s = get();
    const json = s.exportProject();
    const projectId = s.activeCloudProjectId;
    const title = s.activeCloudProjectTitle;
    if (!s.draftStorageFailed && s.lastDraft?.json === json && s.lastDraft.projectId === projectId && s.lastDraft.title === title) return true;
    const saved = saveDraftToStorage(json, Date.now(), s.draftOwner, { projectId, projectTitle: title });
    if (saved) set({ lastDraft: { json, projectId, title }, draftStorageFailed: false });
    else if (!s.draftStorageFailed) set({ draftStorageFailed: true });
    return saved;
  },
  restoreWorkspace: (user, initial = false, copyGuest = false) => {
    const old = get();
    const owner = user?.id ?? null;
    if (!initial && owner === old.draftOwner) {
      set({ authUser: user, authNotice: '', isAuthModalOpen: old.isAuthModalOpen });
      return;
    }
    if (!initial && (old.hasUnsavedChanges || old.activeCloudProjectId || old.notes.length || old.harmonyMidi)) old.persistDraft();
    if (copyGuest && !old.draftOwner && user) {
      set({ authUser: user, draftOwner: owner, lastDraft: null, authNotice: '', activeCloudProjectId: null, activeCloudProjectTitle: null,
        sessionEpoch: old.sessionEpoch + 1, hasUnsavedChanges: true });
      get().persistDraft();
      return;
    }
    const draft = loadDraftFromStorage(owner);
    audioEngine.clearMedia?.();
    set({ ...api.getInitialState(), authUser: user, draftOwner: owner, sessionEpoch: old.sessionEpoch + 1,
      isAuthModalOpen: old.isAuthModalOpen });
    if (draft && get().loadProject(draft.projectJson)) {
      set({ hasUnsavedChanges: true, activeCloudProjectId: owner ? draft.projectId ?? null : null,
        activeCloudProjectTitle: owner ? draft.projectTitle ?? null : null,
        draftStorageFailed: isDraftTemporary(owner),
        lastDraft: isDraftTemporary(owner) ? null : { json: get().exportProject(), projectId: owner ? draft.projectId ?? null : null,
          title: owner ? draft.projectTitle ?? null : null } });
    }
  },
  setAuthUser: (user) => {
    if (user) get().restoreWorkspace(user);
    else set({ authUser: null });
  },
  setActiveCloudProject: (id, title = null) =>
    set({ activeCloudProjectId: id, activeCloudProjectTitle: title }),
  setAuthModalOpen: (open) => set({ isAuthModalOpen: open }),

  // --- Project Save/Load ---
  newProject: () => {
    audioEngine.clearMedia();
    clearDraftFromStorage(get().draftOwner);
    set(state => ({
      ...api.getInitialState(),
      authUser: state.authUser,
      draftOwner: state.draftOwner,
      sessionEpoch: state.sessionEpoch + 1,
      playbackSpeed: state.playbackSpeed,
      songVolume: state.songVolume,
      guitarVolume: state.guitarVolume,
      bassVolume: state.bassVolume,
      drumsVolume: state.drumsVolume,
      vocalsVolume: state.vocalsVolume,
      backingVolume: state.backingVolume,
    }));
  },
  exportProject: () => {
    const state = get();
    // We explicitly extract what we want to save
    const projectData = {
      version: '1.3',
      notes: state.notes,
      harmonyMidi: state.harmonyMidi,
      bpms: state.bpms,
      timeSignatures: state.timeSignatures,
      sections: state.sections,
      ticksPerBeat: state.ticksPerBeat,
      songName: state.songName,
      metadata: state.metadata,
      quantization: state.quantization,
      activeInstrument: state.activeInstrument,
      activeDifficulty: state.activeDifficulty,
      validationWarnings: state.validationWarnings,
      aiSuggestions: state.aiSuggestions,
      lyricsText: state.lyricsText
    };
    return JSON.stringify(projectData, null, 2);
  },
  
  loadProject: (jsonStr: string) => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (!parsed.notes || !parsed.metadata) {
        console.error("Invalid project file");
        return false;
      }
      
      const loadedBpms = normalizeBPMs(
        Array.isArray(parsed.bpms) && parsed.bpms.length > 0
          ? parsed.bpms
          : [{ tick: 0, bpm: parsed.bpm || 120 }]
      );
      const loadedTimeSignatures = normalizeTimeSignatures(
        Array.isArray(parsed.timeSignatures) && parsed.timeSignatures.length > 0
          ? parsed.timeSignatures
          : [{ tick: 0, numerator: 4, denominator: 4 }]
      );

      audioEngine.clearMedia?.();

      set((state) => ({
        ...RESET_SESSION_MEDIA_STATE,
        sessionEpoch: state.sessionEpoch + 1,
        notes: parsed.notes,
        harmonyMidi: typeof parsed.harmonyMidi === 'string' ? parsed.harmonyMidi : undefined,
        bpm: loadedBpms[0].bpm,
        bpms: loadedBpms,
        timeSignatures: loadedTimeSignatures,
        sections: Array.isArray(parsed.sections) ? parsed.sections : [],
        ticksPerBeat: parsed.ticksPerBeat || 192,
        songName: parsed.songName || parsed.metadata.name || UNTITLED,
        metadata: parsed.metadata,
        quantization: parsed.quantization || 16,
        activeInstrument: parsed.activeInstrument || 'guitar',
        activeDifficulty: parsed.activeDifficulty || 'expert',
        validationWarnings: parsed.validationWarnings || [],
        aiSuggestions: parsed.aiSuggestions || [],
        lyricsText: parsed.lyricsText || '',
        historyPast: [],
        historyFuture: [],
        hasUnsavedChanges: false,
      }));
      return true;
    } catch (err) {
      console.error("Failed to parse project file", err);
      return false;
    }
  },

  loadStemFile: (stem: string, file: File) => {
    audioEngine.setStemFile(stem, file);
    set({ isStemsLoaded: true });
  }
}));
