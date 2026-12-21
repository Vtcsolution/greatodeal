/** "Best time" sending: Tuesday to Thursday, 9 am to noon, in the company's own time zone. */

const BEST_DAYS = new Set(['Tue', 'Wed', 'Thu']);
const FROM_HOUR = 9;
const UNTIL_HOUR = 12;
const STEP_MS = 15 * 60 * 1000;

function localParts(date: Date, timeZone: string): { weekday: string; hour: number; minute: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  } catch {
    // An unknown zone name must not stop sending: fall back to UTC.
    parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Etc/UTC', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  }
  const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value) || 0;
  return { weekday, hour, minute };
}

/** Best time to phone: Tuesday to Thursday, 10 to 11:30 am or 2 to 4 pm, in the company's own time zone. */
export function inCallWindow(date: Date, timeZone: string): boolean {
  const { weekday, hour, minute } = localParts(date, timeZone);
  if (!BEST_DAYS.has(weekday)) return false;
  const minutes = hour * 60 + minute;
  return (minutes >= 10 * 60 && minutes < 11 * 60 + 30) || (minutes >= 14 * 60 && minutes < 16 * 60);
}

/** The first moment at or after `from` that is a good time to phone. */
export function nextCallTime(from: Date, timeZone: string): Date {
  if (inCallWindow(from, timeZone)) return from;
  let t = Math.ceil(from.getTime() / STEP_MS) * STEP_MS;
  const limit = t + 8 * 24 * 60 * 60 * 1000;
  for (; t <= limit; t += STEP_MS) {
    const candidate = new Date(t);
    if (inCallWindow(candidate, timeZone)) return candidate;
  }
  return from;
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

/** Working hours for an answer to someone who wrote to us: Monday to Friday, 8 am to 6 pm, in their own time zone. */
export function inWorkHours(date: Date, timeZone: string): boolean {
  const { weekday, hour } = localParts(date, timeZone);
  return !['Sat', 'Sun'].includes(weekday) && hour >= 8 && hour < 18;
}

/** Now, when it is working hours where they are; otherwise the start of their next working day (8 am). */
export function nextWorkTime(from: Date, timeZone: string): Date {
  if (inWorkHours(from, timeZone)) return from;
  let t = Math.ceil(from.getTime() / STEP_MS) * STEP_MS;
  const limit = t + 8 * 24 * 60 * 60 * 1000;
  for (; t <= limit; t += STEP_MS) {
    const candidate = new Date(t);
    if (inWorkHours(candidate, timeZone)) return candidate;
  }
  return from;
}
