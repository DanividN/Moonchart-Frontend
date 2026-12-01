import { afterEach, describe, expect, it, vi } from 'vitest';
import { APIClient } from '../api';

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
});
