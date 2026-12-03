import { BPMChange, secondsToTick } from './utils/timeUtils';
import type { Note } from '../store/useChartStore';

export interface TimestampedLyricWord {
  seconds: number;
  text: string;
}

export interface TimestampedLyricLine {
  seconds: number;
  text: string;
  endSeconds?: number;
  words?: TimestampedLyricWord[];
}

const BRACKET_TAG_GLOBAL_RE = /\[(\d{1,2}:)?(\d{1,2}):(\d{1,2})([.,]\d+)?\]|\[(\d+(?:\.\d+)?)\]/g;
const ANGLE_WORD_TAG_RE = /<(\d{1,2}:)?(\d{1,2}):(\d{1,2})([.,]\d+)?>/g;
const LRC_OFFSET_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const SUBTITLE_CUE_RE =
  /^((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;

function parseClockToSeconds(clock: string): number | null {
  const normalized = clock.trim().replace(',', '.');
  const parts = normalized.split(':');
  if (parts.length === 2) {
    const mins = parseFloat(parts[0]);
    const secs = parseFloat(parts[1]);
    if (Number.isFinite(mins) && Number.isFinite(secs)) {
      return mins * 60 + secs;
    }
    return null;
  }
  if (parts.length === 3) {
    const hrs = parseFloat(parts[0]);
    const mins = parseFloat(parts[1]);
    const secs = parseFloat(parts[2]);
    if (Number.isFinite(hrs) && Number.isFinite(mins) && Number.isFinite(secs)) {
      return hrs * 3600 + mins * 60 + secs;
    }
    return null;
  }
  const raw = parseFloat(normalized);
  return Number.isFinite(raw) ? raw : null;
}

function parseSrtOrVtt(normalizedText: string): TimestampedLyricLine[] {
  const blocks = normalizedText.split(/\n{2,}/);
  const cues: TimestampedLyricLine[] = [];

  for (const block of blocks) {
    const rawLines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (rawLines.length === 0) continue;

    if (
      rawLines[0].startsWith('WEBVTT') ||
      rawLines[0].startsWith('NOTE') ||
      rawLines[0].startsWith('STYLE') ||
      rawLines[0].startsWith('REGION')
    ) {
      continue;
    }

    const timingIdx = rawLines.findIndex((l) => SUBTITLE_CUE_RE.test(l));
    if (timingIdx === -1) continue;

    const timingMatch = rawLines[timingIdx].match(SUBTITLE_CUE_RE);
    if (!timingMatch) continue;

    const startSeconds = parseClockToSeconds(timingMatch[1]);
    const endSeconds = parseClockToSeconds(timingMatch[2]);
    if (startSeconds === null) continue;

    const cueTextRaw = rawLines.slice(timingIdx + 1).join(' ');
    const cleaned = cueTextRaw
      .replace(/<[^>]+>/g, ' ')
      .replace(/\{\\[^}]+\}/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned) continue;

    cues.push({
      seconds: Math.max(0, startSeconds),
      endSeconds: endSeconds !== null && endSeconds > startSeconds ? endSeconds : undefined,
      text: cleaned,
    });
  }

  return cues.sort((a, b) => a.seconds - b.seconds);
}

function extractInlineWords(rawText: string, offsetSec: number): TimestampedLyricWord[] | undefined {
  const matches = Array.from(rawText.matchAll(ANGLE_WORD_TAG_RE));
  if (matches.length === 0) return undefined;

  const words: TimestampedLyricWord[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const startIdx = (m.index ?? 0) + m[0].length;
    const endIdx = i + 1 < matches.length ? (matches[i + 1].index ?? rawText.length) : rawText.length;
    const chunk = rawText.slice(startIdx, endIdx).trim();
    if (!chunk) continue;

    const rawClock = m[0].slice(1, -1);
    const secs = parseClockToSeconds(rawClock);
    if (secs === null) continue;

    const adjusted = Math.max(0, secs - offsetSec);
    // Split multi-word segments cleanly if multiple words share one inline tag
    const subWords = chunk.split(/\s+/).filter(Boolean);
    subWords.forEach((sw, idx) => {
      words.push({
        seconds: adjusted + idx * 0.15,
        text: sw,
      });
    });
  }

  return words.length > 0 ? words : undefined;
}

const SUBTITLE_DOC_RE =
  /^\s*(?:WEBVTT\b|(?:\d+\s*\n)?(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\s*-->)/m;

/**
 * Parses `.lrc`, Enhanced `.lrc` (`<mm:ss.xx>`), `.srt`, `.vtt`, and inline `[mm:ss]` / `[hh:mm:ss]` / `[seconds]` lyrics.
 */
export function parseTimestampedLyrics(text: string): TimestampedLyricLine[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (SUBTITLE_DOC_RE.test(normalized)) {
    const cues = parseSrtOrVtt(normalized);
    if (cues.length > 0) {
      return cues;
    }
  }

  const lines = normalized.split('\n');
  let offsetSec = 0;

  for (const line of lines) {
    const offsetMatch = line.trim().match(LRC_OFFSET_RE);
    if (offsetMatch) {
      offsetSec = parseInt(offsetMatch[1], 10) / 1000;
      break;
    }
  }

  const result: TimestampedLyricLine[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const tagMatches = Array.from(trimmed.matchAll(BRACKET_TAG_GLOBAL_RE));
    if (tagMatches.length === 0) continue;

    const lineTimestamps: number[] = [];
    for (const match of tagMatches) {
      if (match[5] !== undefined) {
        lineTimestamps.push(Math.max(0, parseFloat(match[5]) - offsetSec));
      } else {
        const rawInner = match[0].slice(1, -1);
        const parsedSec = parseClockToSeconds(rawInner);
        if (parsedSec !== null) {
          lineTimestamps.push(Math.max(0, parsedSec - offsetSec));
        }
      }
    }

    if (lineTimestamps.length === 0) continue;

    const rawContent = trimmed.replace(BRACKET_TAG_GLOBAL_RE, '').trim();
    if (!rawContent) continue;

    const words = lineTimestamps.length === 1 ? extractInlineWords(rawContent, offsetSec) : undefined;
    const plainText = rawContent
      .replace(ANGLE_WORD_TAG_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!plainText) continue;

    for (const sec of lineTimestamps) {
      result.push({
        seconds: sec,
        text: plainText,
        ...(words ? { words } : {}),
      });
    }
  }

  return result.sort((a, b) => a.seconds - b.seconds);
}

/**
 * Converts parsed lyric stanzas into non-overlapping vocal track notes synced to the tempo map.
 */
export function buildVocalNotesFromStanzas(params: {
  stanzas: TimestampedLyricLine[];
  bpms: BPMChange[];
  ticksPerBeat: number;
  activeDifficulty: Note['difficulty'];
  existingNotes: Note[];
}): { nextNotes: Note[]; newVocalNotes: Note[] } {
  const { stanzas, bpms, ticksPerBeat, activeDifficulty, existingNotes } = params;
  const nonVocalNotes = existingNotes.filter(
    (n) => !(n.instrument === 'vocals' && n.difficulty === activeDifficulty)
  );

  const defaultStepTicks = Math.max(24, ticksPerBeat);
  const newVocalNotes: Note[] = [];
  const baseId = Date.now();

  stanzas.forEach((stanza, stanzaIdx) => {
    const startTick = Math.max(0, Math.floor(secondsToTick(stanza.seconds, bpms, ticksPerBeat)));

    if (stanza.words && stanza.words.length > 0) {
      let prevTick = startTick - 24;
      stanza.words.forEach((wordObj, wordIdx) => {
        const rawTick = Math.max(0, Math.floor(secondsToTick(wordObj.seconds, bpms, ticksPerBeat)));
        const tick = Math.max(prevTick + 24, rawTick);
        prevTick = tick;

        const nextWordObj = stanza.words?.[wordIdx + 1];
        const nextWordTick = nextWordObj
          ? Math.floor(secondsToTick(nextWordObj.seconds, bpms, ticksPerBeat))
          : tick + Math.round(ticksPerBeat * 0.5);
        const duration = Math.max(24, Math.min(96, Math.max(24, nextWordTick - tick - 12)));

        newVocalNotes.push({
          id: `note-vocal-${baseId}-${stanzaIdx}-${wordIdx}-${Math.random().toString(36).slice(2, 7)}`,
          tick,
          lane: 0,
          duration,
          difficulty: activeDifficulty,
          instrument: 'vocals',
          lyric: wordObj.text,
          phraseStart: wordIdx === 0,
          phraseEnd: wordIdx === (stanza.words?.length ?? 1) - 1,
        });
      });
      return;
    }

    const words = stanza.text.split(/\s+/).filter(Boolean);
    if (words.length === 0) return;

    const nextStanza = stanzas[stanzaIdx + 1];
    let windowEndSec = stanza.endSeconds;
    if (nextStanza) {
      const safeBeforeNext = Math.max(stanza.seconds + 0.2, nextStanza.seconds - 0.08);
      windowEndSec = windowEndSec ? Math.min(windowEndSec, safeBeforeNext) : safeBeforeNext;
    }

    let stepTicks = defaultStepTicks;
    if (windowEndSec !== undefined && windowEndSec > stanza.seconds) {
      const windowEndTick = Math.floor(secondsToTick(windowEndSec, bpms, ticksPerBeat));
      const availableTicks = Math.max(words.length * 24, windowEndTick - startTick);
      stepTicks = Math.min(defaultStepTicks, Math.max(24, Math.floor(availableTicks / words.length)));
    }

    const noteDuration = Math.max(24, Math.min(96, Math.floor(stepTicks * 0.65)));

    words.forEach((word, wordIdx) => {
      const tick = startTick + wordIdx * stepTicks;
      newVocalNotes.push({
        id: `note-vocal-${baseId}-${stanzaIdx}-${wordIdx}-${Math.random().toString(36).slice(2, 7)}`,
        tick,
        lane: 0,
        duration: noteDuration,
        difficulty: activeDifficulty,
        instrument: 'vocals',
        lyric: word,
        phraseStart: wordIdx === 0,
        phraseEnd: wordIdx === words.length - 1,
      });
    });
  });

  return {
    nextNotes: [...nonVocalNotes, ...newVocalNotes],
    newVocalNotes,
  };
}
