import type { Note, ValidationWarning } from '../store/useChartStore';

const isPhraseMarker = (n: Note) => n.type === 'star_power' || n.type === 'solo';

/**
 * Validates playability and structural integrity of the active instrument/difficulty track.
 */
export function validateChartPlayability(params: {
  notes: Note[];
  activeInstrument: Note['instrument'];
  activeDifficulty: Note['difficulty'];
}): ValidationWarning[] {
  const { notes, activeInstrument, activeDifficulty } = params;
  const trackNotes = notes
    .filter((n) => n.instrument === activeInstrument && n.difficulty === activeDifficulty)
    .sort((a, b) => a.tick - b.tick || a.lane - b.lane);

  if (trackNotes.length === 0) return [];

  const warnings: ValidationWarning[] = [];
  const playable = trackNotes.filter((n) => !isPhraseMarker(n));
  const phrases = trackNotes.filter((n) => isPhraseMarker(n));

  // 1. Sustain overlap detection per lane
  const lastByLane = new Map<number, Note>();
  for (const note of playable) {
    const prev = lastByLane.get(note.lane);
    if (prev && prev.duration > 0 && prev.tick + prev.duration > note.tick) {
      warnings.push({
        id: `qa-overlap-${prev.id}-${note.id}`,
        tick: prev.tick,
        severity: 'error',
        message: `Sustain superpuesto en carril ${prev.lane === 7 ? 'Open' : prev.lane + 1} (choca en tick ${note.tick}).`,
      });
    }
    lastByLane.set(note.lane, note);
  }

  // 2. Chord / polyphony ergonomics
  const byTick = new Map<number, Note[]>();
  for (const note of playable) {
    const group = byTick.get(note.tick) || [];
    group.push(note);
    byTick.set(note.tick, group);
  }

  for (const [tick, group] of byTick.entries()) {
    if (activeInstrument === 'drums') {
      const handPads = group.filter((n) => n.lane !== 0);
      if (handPads.length > 2) {
        warnings.push({
          id: `qa-drums-hands-${tick}`,
          tick,
          severity: 'warning',
          message: `Batería tiene ${handPads.length} golpes de mano simultáneos en tick ${tick} (máx. recomendable: 2).`,
        });
      }
    } else if (activeInstrument === 'guitar' || activeInstrument === 'bass') {
      if (group.length > 3) {
        warnings.push({
          id: `qa-chord-${tick}`,
          tick,
          severity: 'warning',
          message: `Acorde de ${group.length} notas en tick ${tick} (difícil de digitar; máximo estándar 3).`,
        });
      }
    } else if (activeInstrument === 'vocals') {
      for (const vNote of group) {
        if (!vNote.lyric || !vNote.lyric.trim()) {
          warnings.push({
            id: `qa-lyric-${vNote.id}`,
            tick: vNote.tick,
            severity: 'warning',
            message: `Nota vocal en tick ${vNote.tick} sin sílaba/letra asignada.`,
          });
        }
      }
    }
  }

  // 3. Empty Star Power or Solo phrases
  for (const phrase of phrases) {
    const endTick = phrase.tick + Math.max(0, phrase.duration);
    const hasInside = playable.some((n) => n.tick >= phrase.tick && n.tick <= endTick);
    if (!hasInside) {
      warnings.push({
        id: `qa-empty-phrase-${phrase.id}`,
        tick: phrase.tick,
        severity: 'warning',
        message: `Frase ${phrase.type === 'solo' ? 'Solo' : 'Star Power'} en tick ${phrase.tick} no contiene notas.`,
      });
    }
  }

  return warnings;
}

/**
 * Automatically trims overlapping sustains and removes empty Star Power / Solo phrases
 * on the active instrument/difficulty track.
 */
export function autoFixChartIssues(
  allNotes: Note[],
  activeInstrument: Note['instrument'],
  activeDifficulty: Note['difficulty']
): Note[] {
  const targetTrack = allNotes
    .filter((n) => n.instrument === activeInstrument && n.difficulty === activeDifficulty)
    .sort((a, b) => a.tick - b.tick || a.lane - b.lane);

  const playable = targetTrack.filter((n) => !isPhraseMarker(n));
  const fixedDurations = new Map<string, number>();

  for (let i = 0; i < playable.length; i++) {
    const curr = playable[i];
    if (curr.duration <= 0) continue;

    // Find next playable note on the same lane
    let nextSameLane: Note | undefined;
    for (let j = i + 1; j < playable.length; j++) {
      if (playable[j].lane === curr.lane && playable[j].tick > curr.tick) {
        nextSameLane = playable[j];
        break;
      }
    }
    if (nextSameLane && curr.tick + curr.duration > nextSameLane.tick) {
      const safeDur = Math.max(0, nextSameLane.tick - curr.tick - 12);
      fixedDurations.set(curr.id, safeDur);
    }
  }

  const removedEmptyPhraseIds = new Set<string>();
  for (const phrase of targetTrack.filter(isPhraseMarker)) {
    const endTick = phrase.tick + Math.max(0, phrase.duration);
    const hasInside = playable.some((n) => n.tick >= phrase.tick && n.tick <= endTick);
    if (!hasInside) {
      removedEmptyPhraseIds.add(phrase.id);
    }
  }

  return allNotes
    .filter((n) => !removedEmptyPhraseIds.has(n.id))
    .map((n) => (fixedDurations.has(n.id) ? { ...n, duration: fixedDurations.get(n.id)! } : n));
}
