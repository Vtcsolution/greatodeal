import { getBusinessType } from './businessTypes';
import { launchSearch } from './launch';
import { queueCompanies, takeAutopilotReady, unqueueAutopilot } from './pgOutreach';
import { getSettingsRow, listPlaces, notePlace, saveAutopilotOn } from './pgStore';

/**
 * Autopilot: works through a saved list of places on its own. Off by default.
 * Every few minutes it queues the companies its searches found and that are
 * ready, then searches one place that is due. Each place comes round again
 * every two weeks.
 */

export const RESEARCH_EVERY_MS = 14 * 24 * 60 * 60 * 1000;
const RETRY_BUSY_MS = 30 * 60 * 1000;

export interface PlaceLike {
  id: string;
  dueAt: Date | null;
}

/** The place to search now: one that is due, longest-waiting first. Never-searched places go first. */
export function pickDuePlace<T extends PlaceLike>(places: T[], now: Date): T | null {
  const due = places.filter((p) => !p.dueAt || p.dueAt.getTime() <= now.getTime());
  if (due.length === 0) return null;
  return due.sort((a, b) => (a.dueAt ? a.dueAt.getTime() : 0) - (b.dueAt ? b.dueAt.getTime() : 0))[0];
}

/** When a place is searched next: in two weeks after a good run, in half an hour after a busy one. */
export function nextDue(searchWorked: boolean, now: Date): Date {
  return new Date(now.getTime() + (searchWorked ? RESEARCH_EVERY_MS : RETRY_BUSY_MS));
}

let working = false;

export async function autopilotTick(): Promise<void> {
  if (working) return;
  working = true;
  try {
    if (!(await getSettingsRow()).autopilotOn) return;

    // Ready companies from autopilot's own searches: best time, with the one follow-up.
    const ready = await takeAutopilotReady(200);
    if (ready.length > 0) await queueCompanies(ready, { mode: 'best', followUp: true, by: 'autopilot' });

    const place = pickDuePlace(await listPlaces(), new Date());
    if (!place) return;
    const type = getBusinessType(place.businessType);
    if (!type) {
      await notePlace(place.id, nextDue(true, new Date()), 'Unknown business type.', false);
      return;
    }

    const launched = await launchSearch({ type, town: place.town, country: place.country, radiusKm: place.radiusKm, wanted: 'all', autopilot: true });
    if (!launched.ok) return; // another search is running: try on the next turn
    const result = await launched.done;
    if (result && result.status === 'done') {
      await notePlace(place.id, nextDue(true, new Date()), `${result.added} new, ${result.merged} already saved.`, true);
    } else {
      // Busy is never "0 found": the place stays due and is tried again soon.
      await notePlace(place.id, nextDue(false, new Date()), result?.error || 'The search did not finish. It will be tried again.', false);
    }
  } catch (err) {
    console.error('companyFinder autopilot error:', err instanceof Error ? err.message : 'unknown');
  } finally {
    working = false;
  }
}

/** Switching autopilot off returns everything it queued to "To send". Emailed companies stay emailed. */
export async function setAutopilot(on: boolean): Promise<number> {
  await saveAutopilotOn(on);
  return on ? 0 : unqueueAutopilot();
}
