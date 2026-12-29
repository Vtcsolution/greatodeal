import { db, pgConfigured } from '../../config/pg';
import { ensureFinderSchema } from '../../db/finderSchema';
import { autopilotTick } from './autopilot';
import { callTick, demoActivityTick } from './callAgent';
import { dealTick } from './dealDesk';
import { sendQueueTick } from './pgOutreach';
import { siteReadTick } from './siteWorker';
import { hiringTick } from '../hiring/hiring';
import { liTick } from '../linkedin/dmDesk';
import { acceptTick, inviteTick } from '../linkedin/outreach';
import { closeTick } from '../closing/closeDesk';
import { phoneDemoTick } from './phoneDemo';

/**
 * Background work for "Find companies". Each tick catches its own errors: an
 * unhandled rejection anywhere in this app takes the whole server down.
 */

const SITE_EVERY_MS = 30 * 1000;
// The send queue sends one email per turn, so this is the pause between two emails.
export const PAUSE_BETWEEN_EMAILS_MS = 45 * 1000;
const AUTOPILOT_EVERY_MS = 5 * 60 * 1000;
// The AI call agent starts at most 10 calls per round.
const CALLS_EVERY_MS = 5 * 60 * 1000;
// What companies do in their demos is read every minute, so the admin hears of it while they are still there.
const DEMO_ACTIVITY_EVERY_MS = 60 * 1000;
// Deal desk: answers are written and sent, and quiet deals nudged, within a minute.
const DEALS_EVERY_MS = 60 * 1000;

let started = false;

export function startCompanyFinderWorkers(): void {
  if (started) return;
  started = true;

  if (!pgConfigured()) {
    console.log('Find companies is off: set DATABASE_URL (PostgreSQL) on the server to switch it on.');
    return;
  }

  // Nothing runs until the tables are there.
  const safely = (tick: () => Promise<void>, name: string) => () => {
    ensureFinderSchema(db())
      .then(tick)
      .catch((err) => console.error(`companyFinder ${name} error:`, err instanceof Error ? err.message : 'unknown'));
  };
  setInterval(safely(siteReadTick, 'site reader'), SITE_EVERY_MS);
  setInterval(safely(() => sendQueueTick(), 'send queue'), PAUSE_BETWEEN_EMAILS_MS);
  setInterval(safely(autopilotTick, 'autopilot'), AUTOPILOT_EVERY_MS);
  setInterval(safely(callTick, 'call agent'), CALLS_EVERY_MS);
  setInterval(safely(async () => { await demoActivityTick(); }, 'demo activity'), DEMO_ACTIVITY_EVERY_MS);
  setInterval(safely(() => dealTick(), 'deal desk'), DEALS_EVERY_MS);
  setInterval(safely(() => hiringTick(), 'hiring'), DEALS_EVERY_MS); // reads the mailbox every ~5 min, ranks CVs as they come
  setInterval(safely(() => liTick(), 'linkedin dms'), DEALS_EVERY_MS); // reads LinkedIn every 5 min, sends replies when their time comes
  setInterval(safely(async () => { await inviteTick(); await acceptTick(); }, 'linkedin outreach'), DEALS_EVERY_MS); // one request when its time comes; new connections every 30 min
  setInterval(safely(() => closeTick(), 'closing'), DEALS_EVERY_MS); // deals, pilot emails, unpaid pilots
  setInterval(safely(() => phoneDemoTick(), 'phone demos'), DEALS_EVERY_MS); // demo agents set up, sample calls made, finished demo calls read
  ensureFinderSchema(db())
    .then(() => console.log('Find companies: PostgreSQL tables are ready.'))
    .catch((err) => console.error('Find companies: PostgreSQL is not reachable:', err instanceof Error ? err.message : 'unknown'));
}
