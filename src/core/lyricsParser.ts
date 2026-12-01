export interface TimestampedLyricLine {
  seconds: number;
  text: string;
}

/**
 * Parses lines prefixed with `[mm:ss]`, `[hh:mm:ss]`, or `[seconds]` into sorted lyric stanzas.
 */
export function parseTimestampedLyrics(text: string): TimestampedLyricLine[] {
  const lines = text.split('\n');
  const result: TimestampedLyricLine[] = [];
  const regex = /\[(\d{1,2}:)?(\d{1,2}):(\d{1,2})(\.\d+)?\]|\[(\d+(\.\d+)?)\]/;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const match = trimmed.match(regex);
    if (match) {
      let seconds = 0;
      if (match[5] !== undefined) {
        seconds = parseFloat(match[5]);
      } else {
        const hoursPart = match[1] ? parseFloat(match[1].replace(':', '')) : 0;
        const minutes = parseFloat(match[2]);
        const secs = parseFloat(match[3]) + (match[4] ? parseFloat(match[4]) : 0);
        seconds = hoursPart * 3600 + minutes * 60 + secs;
      }
      const textPart = trimmed.replace(match[0], '').trim();
      if (textPart) {
        result.push({ seconds, text: textPart });
      }
    }
  }

  return result;
}
