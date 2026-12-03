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

  it('preserves 0-note drafts containing quantization, BPM, time signatures, and sections', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });

    const draftJson = JSON.stringify({
      version: 1,
      songName: 'Pre-Note Setup',
      quantization: 32,
      bpms: [{ tick: 0, bpm: 128 }],
      timeSignatures: [{ tick: 0, numerator: 3, denominator: 4 }],
      sections: [{ tick: 0, name: 'Intro' }],
      notes: [],
    });

    expect(saveDraftToStorage(draftJson, 456789)).toBe(true);
    const restored = loadDraftFromStorage();
    expect(restored).toEqual({
      savedAt: 456789,
      projectJson: draftJson,
    });
    expect(JSON.parse(restored!.projectJson)).toMatchObject({
      quantization: 32,
      notes: [],
      sections: [{ tick: 0, name: 'Intro' }],
    });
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
