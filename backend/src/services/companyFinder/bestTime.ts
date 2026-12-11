/** "Best time" sending: Tuesday to Thursday, 9 am to noon, in the company's own time zone. */

const BEST_DAYS = new Set(['Tue', 'Wed', 'Thu']);
const FROM_HOUR = 9;
const UNTIL_HOUR = 12;
const STEP_MS = 15 * 60 * 1000;

function localParts(date: Date, timeZone: string): { weekday: string; hour: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  } catch {
    // An unknown zone name must not stop sending: fall back to UTC.
    parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Etc/UTC', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  }
  const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value) % 24;
  return { weekday, hour };
}

/** True when `date` is Tuesday to Thursday, 9:00 to 11:59, in `timeZone`. */
export function inBestWindow(date: Date, timeZone: string): boolean {
  const { weekday, hour } = localParts(date, timeZone);
  return BEST_DAYS.has(weekday) && hour >= FROM_HOUR && hour < UNTIL_HOUR;
}

/**
 * The first moment at or after `from` that falls in the best window. If `from`
 * is already inside it, `from` itself is returned.
 */
export function nextBestTime(from: Date, timeZone: string): Date {
  if (inBestWindow(from, timeZone)) return from;
  // Walk forward in quarter-hour steps (clock-change safe, and zones with
  // half-hour offsets still land on their own 9:00). Eight days always covers it.
  let t = Math.ceil(from.getTime() / STEP_MS) * STEP_MS;
  const limit = t + 8 * 24 * 60 * 60 * 1000;
  for (; t <= limit; t += STEP_MS) {
    const candidate = new Date(t);
    if (inBestWindow(candidate, timeZone)) return candidate;
  }
  return from;
}
