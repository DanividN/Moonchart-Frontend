import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTOSAVE_STORAGE_KEY,
  clearDraftFromStorage,
  loadDraftFromStorage,
  saveDraftToStorage,
} from '../autosave';

describe('autosave', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves, loads, and clears project drafts via localStorage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });

    expect(loadDraftFromStorage()).toBeNull();
    expect(saveDraftToStorage('{"notes":[]}', 123456)).toBe(true);
    expect(store.has(AUTOSAVE_STORAGE_KEY)).toBe(true);

    expect(loadDraftFromStorage()).toEqual({
      savedAt: 123456,
      projectJson: '{"notes":[]}',
    });

    clearDraftFromStorage();
    expect(loadDraftFromStorage()).toBeNull();
  });

  it('returns null safely when localStorage contains corrupt JSON', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '{bad json',
      setItem: () => {},
      removeItem: () => {},
    });

    expect(loadDraftFromStorage()).toBeNull();
  });
});
