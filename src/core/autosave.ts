export const AUTOSAVE_STORAGE_KEY = 'mooncharts_autosave_v1';

export interface AutosavePayload {
  savedAt: number;
  projectJson: string;
}

export function saveDraftToStorage(projectJson: string, now: number = Date.now()): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const payload: AutosavePayload = { savedAt: now, projectJson };
    localStorage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadDraftFromStorage(): AutosavePayload | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutosavePayload>;
    if (typeof parsed.projectJson !== 'string' || typeof parsed.savedAt !== 'number') {
      return null;
    }
    return { savedAt: parsed.savedAt, projectJson: parsed.projectJson };
  } catch {
    return null;
  }
}

export function clearDraftFromStorage(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}
