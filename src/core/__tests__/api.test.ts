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

  it('stores JWT on login, attaches Bearer header, and clears session on logout', async () => {
    APIClient.logout();

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'jwt-abc-123', token_type: 'bearer' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 'u-1', email: 'user@example.com', is_active: true, role: 'user' }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

    const user = await APIClient.login('user@example.com', 'password123');
    expect(user.email).toBe('user@example.com');
    expect(APIClient.getAuthToken()).toBe('jwt-abc-123');

    await APIClient.listProjects();
    const [, init] = fetchMock.mock.calls[2];
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer jwt-abc-123');

    APIClient.logout();
    expect(APIClient.getAuthToken()).toBeNull();
  });

  it('throws AuthenticationError, clears token, and notifies listeners on 401', async () => {
    APIClient.setAuthToken('expired-jwt');
    const unauthorizedListener = vi.fn();
    const unsubscribe = APIClient.onUnauthorized(unauthorizedListener);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Could not validate credentials' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    );

    await expect(APIClient.listProjects()).rejects.toBeInstanceOf(AuthenticationError);
    expect(APIClient.getAuthToken()).toBeNull();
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
});
