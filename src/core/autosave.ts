export const LEGACY_DRAFT_KEY = 'mooncharts_autosave_v1';
export const AUTOSAVE_STORAGE_KEY = 'mooncharts_draft_v2:guest';

function draftKey(owner: string | null) {
  return owner ? `mooncharts_draft_v2:user:${owner}` : AUTOSAVE_STORAGE_KEY;
}

export interface AutosavePayload {
  projectId?: string | null;
  projectTitle?: string | null;
  savedAt: number;
  projectJson: string;
}

// Keep the current tab recoverable when the browser rejects a write (quota or private browsing).
const temporaryDrafts = new Map<string, AutosavePayload>();

export function isDraftTemporary(owner: string | null): boolean {
  return temporaryDrafts.has(draftKey(owner));
}

export function saveDraftToStorage(projectJson: string, now: number = Date.now(), owner: string | null = null,
  project?: Pick<AutosavePayload, 'projectId' | 'projectTitle'>): boolean {
  const key = draftKey(owner);
  const payload: AutosavePayload = { savedAt: now, projectJson, ...project };
  try {
    localStorage.setItem(key, JSON.stringify(payload));
    temporaryDrafts.delete(key);
    return true;
  } catch {
    temporaryDrafts.set(key, payload);
    return false;
  }
}

export function loadDraftFromStorage(owner: string | null = null, legacy = false): AutosavePayload | null {
  const key = legacy ? LEGACY_DRAFT_KEY : draftKey(owner);
  const temporary = temporaryDrafts.get(key);
  if (temporary) return temporary;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutosavePayload>;
    if (typeof parsed.projectJson !== 'string' || typeof parsed.savedAt !== 'number') {
      return null;
    }
    return { ...parsed, savedAt: parsed.savedAt, projectJson: parsed.projectJson };
  } catch {
    return null;
  }
}

export function clearDraftFromStorage(owner: string | null = null): void {
  temporaryDrafts.delete(draftKey(owner));
  try {
    localStorage.removeItem(draftKey(owner));
  } catch {
    // Ignore storage access errors
  }
}
