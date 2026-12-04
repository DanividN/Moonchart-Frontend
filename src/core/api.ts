// API Client to interact with FastAPI and Celery worker.
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api/v1';
const API_ORIGIN = BASE_URL.replace(/\/api\/v1\/?$/, '');
const REQUEST_TIMEOUT_MS = 30_000;
const HEALTHCHECK_TIMEOUT_MS = 4_000;
const MAX_POLL_ATTEMPTS = 480; // Up to 12 minutes at 1.5s polling for full-song CPU Demucs separation
export const SESSION_EVENT = 'mooncharts_session_change';

export class AuthenticationError extends Error {
  constructor(message: string = 'Sesión expirada o no autenticada') {
    super(message);
    this.name = 'AuthenticationError';
  }
}

export interface HealthCheckResult {
  connected: boolean;
  pipelineReady: boolean;
  demucsAvailable?: boolean;
  ffmpegAvailable?: boolean;
  oggEncodingAvailable?: boolean;
  endpoint?: string;
  detail?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  is_active: boolean;
  email_verified?: boolean;
  role: string;
}

export interface CloudProject {
  id: string;
  owner_id: string;
  title: string;
  artist: string;
  bpm_base: number;
  visibility: string;
  chart_data?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface UploadedAudioAsset {
  id: string;
  project_id?: string | null;
  s3_key: string;
  asset_type: string;
  status: string;
}

export interface ConImportResponse {
  job_id: string;
  master_asset_id: string;
  filename: string;
  midi_base64: string | null;
  chart_text: string | null;
  metadata: {
    name?: string | null;
    artist?: string | null;
    album?: string | null;
    genre?: string | null;
    charter?: string | null;
    year?: string | null;
    ranks?: Record<string, number>;
  };
  stems: string[];
}

export interface TriggerAnalysisParams {
  instrument: string;
  bpm?: number;
  bpms?: Array<{ tick: number; bpm: number }>;
  timeSignatures?: Array<{ tick: number; numerator: number; denominator: number }>;
  audioOffset?: number;
  quantization?: number;
  ticksPerBeat?: number;
  difficulty?: string;
  genre?: string;
  sensitivity?: number;
  isIsolatedStem?: boolean;
  useNeuralModel?: boolean;
  guideLyrics?: string;
  masterAssetId?: string | null;
  stemAssetId?: string | null;
  projectId?: string | null;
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
      type?: 'strum' | 'hopo' | 'tap' | 'open' | 'kick_pedal' | 'cymbal' | 'star_power' | 'solo';
      lyric?: string;
      vocalPitch?: number | null;
      phraseStart?: boolean;
      phraseEnd?: boolean;
    }>;
    detected_bpm?: number;
    warnings?: Array<{
      id: string;
      tick: number;
      message: string;
      severity: 'info' | 'warning' | 'error';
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

async function extractErrorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { detail?: unknown; message?: unknown };
    if (typeof data.detail === 'string') return data.detail;
    if (typeof data.message === 'string') return data.message;
  } catch {
    // Ignore non-JSON error responses
  }
  return fallback;
}

export class APIClient {
  static accountId: string | null = null;
  private static unauthorizedListeners = new Set<() => void>();

  private static broadcastSessionChange(action: string) {
    try {
      localStorage.setItem(SESSION_EVENT, action + ':' + crypto.randomUUID());
    } catch { /* Browser storage may be disabled. */ }
  }

  public static onUnauthorized(listener: () => void): () => void {
    this.unauthorizedListeners.add(listener);
    return () => {
      this.unauthorizedListeners.delete(listener);
    };
  }

  private static notifyUnauthorized(): void {
    this.accountId = null;
    this.unauthorizedListeners.forEach((cb) => cb());
  }

  private static async authorizedFetch(
    input: string,
    init: RequestInit = {},
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<Response> {
    const account = this.accountId;
    const headers = new Headers(init.headers);
    headers.set('X-Mooncharts-Client', 'editor');
    headers.set('X-Mooncharts-Account', account ?? 'guest');
    const res = await fetchWithTimeout(input, { ...init, credentials: 'include', headers }, timeoutMs);
    if (account !== this.accountId) throw new Error('La cuenta activa ha cambiado.');
    if (res.status === 401) {
      this.notifyUnauthorized();
      throw new AuthenticationError(await extractErrorDetail(res, 'Debes iniciar sesión para continuar.'));
    }
    return res;
  }

  // --- Auth Endpoints ---
  public static async register(email: string, password: string): Promise<AuthUser> {
    const res = await fetchWithTimeout(`${BASE_URL}/users/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'No se pudo registrar el usuario'));
    }
    return (await res.json()) as AuthUser;
  }

  public static async login(email: string, password: string): Promise<AuthUser> {
    const body = new URLSearchParams({ username: email, password });
    const res = await fetchWithTimeout(`${BASE_URL}/users/session`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Mooncharts-Client': 'editor' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'Credenciales inválidas'));
    }
    const user = await res.json() as AuthUser;
    this.accountId = user.id;
    this.broadcastSessionChange('login');
    return user;
  }

  public static async getMe(): Promise<AuthUser> {
    const res = await fetchWithTimeout(`${BASE_URL}/users/me`, { credentials: 'include', cache: 'no-store' }, 5000);
    if (res.status === 401) throw new AuthenticationError();
    if (!res.ok) throw new Error('No se pudo obtener el perfil');
    return await res.json() as AuthUser;
  }

  public static async accountAction(action: 'forgot-password' | 'reset-password' | 'verify-email' |
    'resend-verification' | 'change-password' | 'logout' | 'logout-all', data?: Record<string, string>) {
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
    const url = `${BASE_URL}/users/${action}`;
    const isPublic = ['forgot-password', 'reset-password', 'verify-email'].includes(action);
    const response = isPublic ? await fetchWithTimeout(url, init) : await this.authorizedFetch(url, init);
    if (!response.ok) throw new Error(await extractErrorDetail(response, 'No se pudo completar la solicitud.'));
    if (['logout', 'logout-all', 'change-password'].includes(action)) this.accountId = null;
    if (action !== 'forgot-password' && action !== 'resend-verification') this.broadcastSessionChange(action);
  }

  // --- Cloud Projects Endpoints ---
  public static async listProjects(): Promise<CloudProject[]> {
    const res = await this.authorizedFetch(`${BASE_URL}/projects/`);
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'No se pudieron cargar los proyectos'));
    }
    return (await res.json()) as CloudProject[];
  }

  public static async createProject(payload: {
    title: string;
    artist: string;
    bpm_base: number;
    visibility?: string;
    chart_data?: Record<string, unknown>;
  }): Promise<CloudProject> {
    const res = await this.authorizedFetch(`${BASE_URL}/projects/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'No se pudo guardar el proyecto en la nube'));
    }
    return (await res.json()) as CloudProject;
  }

  public static async updateProject(
    projectId: string,
    payload: Partial<{
      title: string;
      artist: string;
      bpm_base: number;
      visibility: string;
      chart_data: Record<string, unknown>;
    }>
  ): Promise<CloudProject> {
    const res = await this.authorizedFetch(`${BASE_URL}/projects/${projectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'No se pudo actualizar el proyecto'));
    }
    return (await res.json()) as CloudProject;
  }

  public static async deleteProject(projectId: string): Promise<void> {
    const res = await this.authorizedFetch(`${BASE_URL}/projects/${projectId}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'No se pudo eliminar el proyecto'));
    }
  }

  // --- Audio & AI Endpoints ---
  public static async uploadAudio(file: File, projectId?: string | null): Promise<UploadedAudioAsset> {
    const formData = new FormData();
    formData.append('file', file);
    const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';

    const res = await this.authorizedFetch(`${BASE_URL}/audio/upload${query}`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'Failed to upload audio asset'));
    }
    return (await res.json()) as UploadedAudioAsset;
  }

  public static async uploadStem(file: File, projectId?: string | null): Promise<UploadedAudioAsset> {
    const formData = new FormData();
    formData.append('file', file);
    const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';

    const res = await this.authorizedFetch(`${BASE_URL}/audio/upload-stem${query}`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'Failed to upload stem file'));
    }

    return (await res.json()) as UploadedAudioAsset;
  }

  public static async triggerAnalysis(params: TriggerAnalysisParams): Promise<{ id: string }> {
    const {
      instrument,
      bpm = 120.0,
      bpms,
      timeSignatures,
      audioOffset,
      quantization,
      ticksPerBeat = 192,
      difficulty = 'expert',
      genre,
      sensitivity = 60,
      isIsolatedStem = false,
      useNeuralModel,
      guideLyrics,
      masterAssetId = null,
      stemAssetId = null,
      projectId = null,
    } = params;

    const res = await this.authorizedFetch(`${BASE_URL}/audio/process`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        job_type: `midi_generation:${instrument}`,
        project_id: projectId || undefined,
        master_asset_id: masterAssetId || undefined,
        stem_asset_id: stemAssetId || undefined,
        options: {
          bpm,
          bpms: bpms && bpms.length > 0 ? bpms : undefined,
          time_signatures: timeSignatures && timeSignatures.length > 0 ? timeSignatures : undefined,
          audio_offset: typeof audioOffset === 'number' ? audioOffset : undefined,
          quantization: typeof quantization === 'number' ? quantization : undefined,
          ticks_per_beat: ticksPerBeat,
          difficulty,
          genre: genre || undefined,
          sensitivity,
          is_isolated_stem: isIsolatedStem,
          use_neural_model: typeof useNeuralModel === 'boolean' ? useNeuralModel : undefined,
          guide_lyrics: guideLyrics && guideLyrics.trim() ? guideLyrics : undefined,
        },
      }),
    });

    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'Failed to trigger audio processing'));
    }
    return await res.json();
  }

  public static async importConPackage(file: File, projectId?: string | null): Promise<ConImportResponse> {
    const formData = new FormData();
    formData.append('file', file);

    const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
    const res = await this.authorizedFetch(`${BASE_URL}/audio/import-con${query}`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, 'No se pudo importar el paquete Xbox 360 CON'));
    }
    return await res.json();
  }

  public static async pollJob(jobId: string): Promise<JobStatusResponse> {
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
      const res = await this.authorizedFetch(`${BASE_URL}/audio/jobs/${jobId}`);
      if (!res.ok) {
        throw new Error(await extractErrorDetail(res, 'Error fetching job status'));
      }

      const job: JobStatusResponse = await res.json();
      if (job.status === 'completed') {
        return job;
      }
      if (job.status === 'failed') {
        throw new Error(job.error_details || 'Job execution failed');
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    throw new Error('Audio processing job timed out');
  }

  public static async downloadStem(jobId: string, stemName: string): Promise<ArrayBuffer> {
    const res = await this.authorizedFetch(
      `${BASE_URL}/audio/download/stem/${jobId}/${stemName}`,
      {},
      60_000
    );
    if (!res.ok) {
      throw new Error(await extractErrorDetail(res, `Failed to download stem "${stemName}"`));
    }
    return await res.arrayBuffer();
  }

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
          let demucsAvailable: boolean | undefined;
          let ffmpegAvailable: boolean | undefined;
          let oggEncodingAvailable: boolean | undefined;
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
              if (typeof payload.demucs_available === 'boolean') {
                demucsAvailable = payload.demucs_available;
              }
              if (typeof payload.ffmpeg_available === 'boolean') {
                ffmpegAvailable = payload.ffmpeg_available;
              }
              if (typeof payload.ogg_encoding_available === 'boolean') {
                oggEncodingAvailable = payload.ogg_encoding_available;
              }
              if (typeof payload.status === 'string') {
                detail = payload.status;
              }
            } catch {
              // Ignore non-parseable JSON payload on 200 OK
            }
          }
          return {
            connected: true,
            pipelineReady,
            demucsAvailable,
            ffmpegAvailable,
            oggEncodingAvailable,
            endpoint: url,
            detail,
          };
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
