// API Client to interact with FastAPI and Celery worker.
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1';
const API_ORIGIN = BASE_URL.replace(/\/api\/v1\/?$/, '');
const REQUEST_TIMEOUT_MS = 30_000;
const HEALTHCHECK_TIMEOUT_MS = 4_000;
const MAX_POLL_ATTEMPTS = 120;

export interface HealthCheckResult {
  connected: boolean;
  pipelineReady: boolean;
  endpoint?: string;
  detail?: string;
}

export interface JobStatusResponse {
  id: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error_details?: string;
  result_data?: {
    notes?: Array<{
      id: string;
      tick: number;
      lane: number;
      confidence: number;
      reason: string;
      duration?: number;
      type?: 'strum' | 'hopo' | 'tap' | 'kick_pedal' | 'star_power' | 'solo';
      lyric?: string;
    }>;
  };
}

async function fetchWithTimeout(input: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class APIClient {
  // 3. Upload audio file
  public static async uploadAudio(file: File): Promise<unknown> {
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetchWithTimeout(`${BASE_URL}/audio/upload`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      throw new Error('Failed to upload audio asset');
    }
    return await res.json();
  }

  // 3.5. Upload isolated stem file
  public static async uploadStem(file: File): Promise<unknown> {
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetchWithTimeout(`${BASE_URL}/audio/upload-stem`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      throw new Error('Failed to upload stem file');
    }

    return await res.json();
  }

  // 4. Trigger Celery processing pipeline
  public static async triggerAnalysis(
    instrument: string,
    bpm: number = 120.0,
    isIsolatedStem: boolean = false
  ): Promise<{ id: string }> {
    const res = await fetchWithTimeout(`${BASE_URL}/audio/process`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        job_type: `midi_generation:${instrument}`, // Passes the target instrument to the backend pipeline
        options: {
          bpm,
          is_isolated_stem: isIsolatedStem,
        },
      }),
    });

    if (!res.ok) {
      throw new Error('Failed to trigger audio processing');
    }
    return await res.json();
  }

  // 5. Poll job status until completed
  public static async pollJob(jobId: string): Promise<JobStatusResponse> {
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
      const res = await fetchWithTimeout(`${BASE_URL}/audio/jobs/${jobId}`);
      if (!res.ok) {
        throw new Error('Error fetching job status');
      }

      const job: JobStatusResponse = await res.json();
      if (job.status === 'completed') {
        return job;
      }
      if (job.status === 'failed') {
        throw new Error(job.error_details || 'Job execution failed');
      }

      // Wait 1.5 seconds before next poll
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    throw new Error('Audio processing job timed out');
  }

  // 6. Download processed stem or master audio
  public static async downloadStem(jobId: string, stemName: string): Promise<ArrayBuffer> {
    const res = await fetchWithTimeout(`${BASE_URL}/audio/download/stem/${jobId}/${stemName}`, undefined, 60_000);
    if (!res.ok) {
      throw new Error(`Failed to download stem "${stemName}"`);
    }
    return await res.arrayBuffer();
  }

  // 7. Real backend health check
  public static async checkHealth(): Promise<HealthCheckResult> {
    const customHealthUrl = import.meta.env.VITE_HEALTH_URL;
    const candidates = customHealthUrl
      ? [customHealthUrl]
      : [`${BASE_URL}/health`, `${API_ORIGIN}/health`, `${API_ORIGIN}/openapi.json`];

    let lastDetail = 'Servidor no accesible';

    for (const url of candidates) {
      try {
        const res = await fetchWithTimeout(url, { method: 'GET' }, HEALTHCHECK_TIMEOUT_MS);
        if (res.ok) {
          let pipelineReady = true;
          let detail = 'OK';
          const contentType = res.headers.get('content-type') || '';
          if (contentType.includes('application/json')) {
            try {
              const payload = (await res.json()) as Record<string, unknown>;
              if (typeof payload.pipeline_ready === 'boolean') {
                pipelineReady = payload.pipeline_ready;
              } else if (typeof payload.celery_ready === 'boolean') {
                pipelineReady = payload.celery_ready;
              }
              if (typeof payload.status === 'string') {
                detail = payload.status;
              }
            } catch {
              // Ignore non-parseable JSON payload on 200 OK
            }
          }
          return { connected: true, pipelineReady, endpoint: url, detail };
        }
        lastDetail = `HTTP ${res.status} en ${url}`;
        if (res.status !== 404) {
          return { connected: false, pipelineReady: false, endpoint: url, detail: lastDetail };
        }
      } catch (err) {
        lastDetail = err instanceof Error ? err.message : 'Error de red';
      }
    }

    return { connected: false, pipelineReady: false, detail: lastDetail };
  }
}
