import type { Note } from '../store/useChartStore';

interface KaraokeSyllable {
  text: string;
  tick: number;
  endTick: number;
}

interface KaraokePhrase {
  text: string;
  syllables: KaraokeSyllable[];
}

/** Builds display text from vocal notes in tick order, keeping each syllable's timing. */
export function buildKaraokePhrases(notes: readonly Note[]): KaraokePhrase[] {
  const phrases: KaraokePhrase[] = [];
  let syllables: KaraokeSyllable[] = [];
  let joinNext = false;
  let wordCount = 0;
  let previousTick = 0;
  let hasMarkedStart = false;

  function finishPhrase() {
    if (syllables.length) {
      phrases.push({ text: syllables.map(s => s.text).join(''), syllables });
    }
    syllables = [];
    joinNext = false;
    wordCount = 0;
    hasMarkedStart = false;
  }

  for (const note of notes) {
    const raw = (note.lyric ?? (note.vocalPitch === undefined ? 'la' : '')).trim();
    const lyric = raw.replace(/[+#^*%$/]/g, '').replace(/[_§]/g, ' ');
    const endTick = note.tick + Math.max(48, note.duration);
    if (note.phraseStart) {
      finishPhrase();
      hasMarkedStart = true;
    }

    if (lyric) {
      // Automatic line breaks belong between words, even if a word spans many notes.
      if (!hasMarkedStart && !joinNext && (wordCount >= 8 || note.tick - previousTick > 768)) {
        finishPhrase();
      }
      const previous = syllables[syllables.length - 1];
      if (previous) previous.endTick = Math.min(previous.endTick, note.tick);
      const separator = syllables.length && !joinNext ? ' ' : '';
      if (!joinNext) wordCount++;
      joinNext = /[-=]$/.test(lyric);
      const text = lyric.replace(/-$/, '').replace(/=/g, '-');
      syllables.push({ text: separator + text, tick: note.tick, endTick });
    } else if (raw.includes('+') && syllables.length) {
      const previous = syllables[syllables.length - 1];
      previous.endTick = Math.max(previous.endTick, endTick);
    }
    previousTick = note.tick;
    if (note.phraseEnd) finishPhrase();
  }
  finishPhrase();
  return phrases;
}
