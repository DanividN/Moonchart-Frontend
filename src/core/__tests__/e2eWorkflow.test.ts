import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIClient } from '../api';
import { exportToChartFile } from '../chartExporter';
import { copyNotesSelection, pasteNotesAtTick, quantizeSelectedNotes } from '../chartHelpers';
import { parseChartFile } from '../chartImporter';
import { autoFixChartIssues, validateChartPlayability } from '../chartValidator';
import { useChartStore } from '../../store/useChartStore';

vi.mock('../audio/audioEngine', () => ({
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
    loadStemsFromBackend: vi.fn().mockResolvedValue(undefined),
  },
}));

describe('End-to-End Frontend Charting & Cloud Persistence Workflow', () => {
  beforeEach(() => {
    APIClient.logout();
    useChartStore.setState({
      notes: [],
      bpm: 120,
      bpms: [{ tick: 0, bpm: 120 }],
      ticksPerBeat: 192,
      activeInstrument: 'guitar',
      activeDifficulty: 'expert',
      aiSuggestions: [],
      validationWarnings: [],
      lyricsText: '',
      authUser: null,
      activeCloudProjectId: null,
      activeCloudProjectTitle: null,
      historyPast: [],
      historyFuture: [],
      metadata: {
        name: 'Untitled',
        artist: 'Unknown',
        album: 'Single',
        charter: 'Tester',
        year: '2026',
        genre: 'Rock',
        diff_guitar: 3,
        diff_bass: 2,
        diff_drums: 3,
        diff_vocals: 2,
        diff_band: 3,
        offset: 0,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('completes auth -> AI generation -> edit/quantize -> QA autofix -> cloud save -> export/reimport round-trip', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      // 1. Login + getMe
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'e2e-jwt-token', token_type: 'bearer' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'u-e2e', email: 'e2e@charts.dev', is_active: true, role: 'user' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      // 2. Upload audio + trigger analysis + poll job
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'asset-master-1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'job-e2e-1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'job-e2e-1',
            status: 'completed',
            result_data: {
              detected_bpm: 142,
              notes: [
                { id: 'ai-1', tick: 197, lane: 0, duration: 240, confidence: 0.92, reason: 'Guitar peak', type: 'strum' },
                { id: 'ai-2', tick: 384, lane: 0, duration: 0, confidence: 0.88, reason: 'Guitar peak', type: 'hopo' },
                { id: 'ai-3', tick: 1920, lane: 0, duration: 192, confidence: 0.81, reason: 'Empty SP', type: 'star_power' },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
      // 3. Save cloud project
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'proj-e2e-1',
            title: 'E2E Symphony',
            artist: 'Antigravity Band',
            bpm_base: 142,
            visibility: 'private',
            owner_id: 'u-e2e',
            chart_data: null,
            created_at: '2026-12-02T10:00:00',
            updated_at: '2026-12-02T10:00:00',
          }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        )
      );

    // Step A: Authenticate user
    const user = await APIClient.login('e2e@charts.dev', 'secretpassword');
    useChartStore.getState().setAuthUser(user);
    expect(useChartStore.getState().authUser?.email).toBe('e2e@charts.dev');

    // Step B: Upload audio, trigger AI, and poll completed suggestions
    const wavFile = new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69])], 'song.wav', {
      type: 'audio/wav',
    });
    const uploaded = await APIClient.uploadAudio(wavFile);
    const jobCreated = await APIClient.triggerAnalysis({
      instrument: 'guitar',
      bpm: 142,
      ticksPerBeat: 192,
      difficulty: 'expert',
      sensitivity: 75,
      isIsolatedStem: false,
      masterAssetId: uploaded.id,
    });
    const polled = await APIClient.pollJob(jobCreated.id);

    useChartStore.getState().setBpm(polled.result_data?.detected_bpm ?? 120);
    useChartStore.getState().setSuggestions(polled.result_data?.notes ?? []);
    useChartStore.getState().acceptAllSuggestions(0.75);

    // Step C: Quantize slightly off-grid AI note (197 -> 192) & copy/paste riff later
    const initialNotes = useChartStore.getState().notes;
    const firstId = initialNotes[0].id;
    const quantized = quantizeSelectedNotes(initialNotes, new Set([firstId]), 48);
    const clip = copyNotesSelection(quantized, new Set([firstId]));
    const { nextNotes } = pasteNotesAtTick({
      clipboard: clip,
      targetTick: 768,
      existingNotes: quantized,
      activeInstrument: 'guitar',
      activeDifficulty: 'expert',
    });
    useChartStore.setState({ notes: nextNotes });

    // Step D: Validate QA warnings detect overlapping sustain (tick 192 dur 240 collides with 384) & empty Star Power
    const warningsBefore = validateChartPlayability({
      notes: useChartStore.getState().notes,
      activeInstrument: 'guitar',
      activeDifficulty: 'expert',
    });
    expect(warningsBefore.some((w) => w.severity === 'error')).toBe(true);
    expect(warningsBefore.some((w) => w.id.startsWith('qa-empty-phrase-'))).toBe(true);

    // Auto-fix removes empty phrases & trims overlapping sustain
    const fixed = autoFixChartIssues(useChartStore.getState().notes, 'guitar', 'expert');
    useChartStore.setState({ notes: fixed });

    const warningsAfter = validateChartPlayability({
      notes: useChartStore.getState().notes,
      activeInstrument: 'guitar',
      activeDifficulty: 'expert',
    });
    expect(warningsAfter).toHaveLength(0);

    // Step E: Save project to PostgreSQL via API
    const state = useChartStore.getState();
    const saved = await APIClient.createProject({
      title: 'E2E Symphony',
      artist: 'Antigravity Band',
      bpm_base: state.bpm,
      chart_data: {
        version: 1,
        notes: state.notes,
        bpms: state.bpms,
        ticksPerBeat: state.ticksPerBeat,
        metadata: state.metadata,
        lyricsText: state.lyricsText,
      },
    });
    expect(saved.id).toBe('proj-e2e-1');
    expect(fetchMock).toHaveBeenCalledTimes(6);

    // Step F: Export `.chart` and re-import round-trip fidelity check
    const exportedText = exportToChartFile(
      state.notes,
      state.bpms,
      { ...state.metadata, name: 'E2E Symphony', artist: 'Antigravity Band' },
      'expert',
      state.ticksPerBeat
    );
    const reimported = parseChartFile(exportedText);
    expect(reimported.metadata.name).toBe('E2E Symphony');
    expect(reimported.bpms?.[0]?.bpm).toBe(142);
    expect(reimported.notes.filter((n) => n.instrument === 'guitar' && n.difficulty === 'expert')).toHaveLength(3);
  });
});
