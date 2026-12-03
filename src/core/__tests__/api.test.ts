import { afterEach, describe, expect, it, vi } from 'vitest';
import { APIClient, AuthenticationError } from '../api';

describe('APIClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checkHealth returns connected when primary health endpoint responds 200', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'ok', pipeline_ready: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const result = await APIClient.checkHealth();
    expect(result.connected).toBe(true);
    expect(result.pipelineReady).toBe(true);
    expect(result.detail).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('checkHealth falls back to /health or /openapi.json when /api/v1/health returns 404', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'healthy', celery_ready: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

    const result = await APIClient.checkHealth();
    expect(result.connected).toBe(true);
    expect(result.pipelineReady).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('checkHealth returns offline when network fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network error'));

    const result = await APIClient.checkHealth();
    expect(result.connected).toBe(false);
    expect(result.pipelineReady).toBe(false);
    expect(result.detail).toBe('Network error');
  });

  it('triggerAnalysis sends difficulty, sensitivity, ticks_per_beat, and asset IDs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'job-99' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const res = await APIClient.triggerAnalysis({
      instrument: 'guitar',
      bpm: 138,
      ticksPerBeat: 192,
      difficulty: 'hard',
      sensitivity: 75,
      isIsolatedStem: false,
      masterAssetId: 'master-1',
    });

    expect(res.id).toBe('job-99');
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      job_type: 'midi_generation:guitar',
      master_asset_id: 'master-1',
      options: {
        bpm: 138,
        ticks_per_beat: 192,
        difficulty: 'hard',
        sensitivity: 75,
        is_isolated_stem: false,
      },
    });
  });

  it('pollJob resolves when job status is completed and rejects when failed', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'job-1', status: 'completed', result_data: { notes: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const job = await APIClient.pollJob('job-1');
    expect(job.status).toBe('completed');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'job-2', status: 'failed', error_details: 'Demucs crashed' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(APIClient.pollJob('job-2')).rejects.toThrow('Demucs crashed');
  });

  it('uses a cookie session bound to the expected account and revokes it on logout', async () => {
    const mock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ id: 'u1', email: 'user@example.com' }))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await APIClient.login('user@example.com', 'password123');
    await APIClient.listProjects();
    expect(mock.mock.calls[0][0]).toContain('/users/session');
    expect(mock.mock.calls[1][1]?.credentials).toBe('include');
    expect(new Headers(mock.mock.calls[1][1]?.headers).get('X-Mooncharts-Account')).toBe('u1');
    await APIClient.accountAction('logout');
    expect(mock.mock.calls[2][0]).toContain('/users/logout');
    expect(APIClient.accountId).toBeNull();
  });

  it('notifies listeners when the session has expired', async () => {
    APIClient.accountId = 'expired-account';
    const unauthorizedListener = vi.fn();
    const unsubscribe = APIClient.onUnauthorized(unauthorizedListener);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Could not validate credentials' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(APIClient.listProjects()).rejects.toBeInstanceOf(AuthenticationError);
    expect(APIClient.accountId).toBeNull();
    expect(unauthorizedListener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('triggerAnalysis forwards tempo map, time signatures, audio offset, quantization, and neural flag', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'job-neural-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await APIClient.triggerAnalysis({
      instrument: 'guitar',
      bpm: 132,
      bpms: [{ tick: 0, bpm: 132 }, { tick: 1920, bpm: 144 }],
      timeSignatures: [{ tick: 0, numerator: 3, denominator: 4 }],
      audioOffset: 0.25,
      quantization: 12,
      ticksPerBeat: 192,
      difficulty: 'expert',
      genre: 'pop',
      sensitivity: 70,
      isIsolatedStem: false,
      useNeuralModel: true,
      masterAssetId: 'm-1',
    });

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(body.options).toEqual({
      bpm: 132,
      bpms: [{ tick: 0, bpm: 132 }, { tick: 1920, bpm: 144 }],
      time_signatures: [{ tick: 0, numerator: 3, denominator: 4 }],
      audio_offset: 0.25,
      quantization: 12,
      ticks_per_beat: 192,
      difficulty: 'expert',
      genre: 'pop',
      sensitivity: 70,
      is_isolated_stem: false,
      use_neural_model: true,
    });
  });

  it('triggerAnalysis forwards guide_lyrics for karaoke vocal alignment when provided', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'job-vocals-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    await APIClient.triggerAnalysis({
      instrument: 'vocals',
      bpm: 156.6,
      guideLyrics: '[00:14.19] Por tu amor he sufrido tanto',
      masterAssetId: 'm-voc',
    });

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(body.job_type).toBe('midi_generation:vocals');
    expect(body.options.guide_lyrics).toBe('[00:14.19] Por tu amor he sufrido tanto');
  });
});
