import { db } from '../../config/pg';
import { crmReady } from '../companyFinder/callAgent';

/**
 * Every part of the sales machine that runs by itself, in the order a deal goes through them: whether it is on,
 * and what it still needs before it can work. One switch turns them all on or off.
 */

export interface AutoPart { key: string; label: string; what: string; on: boolean; ready: boolean; missing: string; href: string }

export async function autoParts(): Promise<AutoPart[]> {
  const one = async (sql: string) => (await db().query(sql)).rows[0] || {};
  const [finder, places, call, deal, li, close, crm, pay] = await Promise.all([
    one('SELECT autopilot_on FROM finder_settings WHERE id = 1'),
    one('SELECT count(*)::int AS n FROM autopilot_places'),
    one('SELECT is_on, agent_id, demo_auto FROM call_settings WHERE id = 1'),
    one('SELECT auto_send FROM deal_settings WHERE id = 1'),
    one('SELECT is_on, account_id, invite_on, searches FROM li_settings WHERE id = 1'),
    one('SELECT is_on FROM close_settings WHERE id = 1'),
    crmReady().catch(() => false),
    one(`SELECT count(*)::int AS n FROM deal_payments`),
  ]);
  const linked = !!li.account_id;
  return [
    { key: 'find', label: 'Find companies and email them', what: 'Finds businesses in your places, reads their websites, emails each one at its best time, with one follow-up.', on: !!finder.autopilot_on, ready: Number(places.n) > 0, missing: 'Add places (kind of business + town) on Find Companies → Autopilot.', href: '/admin/dashboard/find-companies' },
    { key: 'calls', label: 'AI calls', what: 'Calls the companies that opened the email, at their best hours, and books the demo.', on: !!call.is_on, ready: !!call.agent_id, missing: 'Press "Set up the agent" on Call agent, and top up the call credit.', href: '/admin/dashboard/call-agent' },
    { key: 'demos', label: 'Demos go out by themselves', what: 'Each demo is made from the company\'s whole website and emailed at their working time, without waiting for your OK.', on: !!call.demo_auto, ready: !!crm, missing: 'The demo engine is not running on the server.', href: '/admin/dashboard/demos' },
    { key: 'replies', label: 'AI answers every reply', what: 'Answers each email reply within minutes, and follows up with demos nobody answered.', on: deal.auto_send !== false, ready: true, missing: '', href: '/admin/dashboard/replies' },
    { key: 'li_invites', label: 'LinkedIn requests + first DM', what: 'Sends connection requests to your searches every working day, and a first DM when they accept.', on: !!li.invite_on, ready: linked && !!String(li.searches || '').trim(), missing: linked ? 'Add your searches (for example "real estate broker", place "Dubai") below.' : 'Connect LinkedIn on LinkedIn DMs.', href: linked ? '' : '/admin/dashboard/linkedin-dms' },
    { key: 'li_replies', label: 'AI answers LinkedIn', what: 'Answers every reply to our DMs, makes demos when they ask.', on: !!li.is_on, ready: linked, missing: 'Connect LinkedIn on LinkedIn DMs.', href: '/admin/dashboard/linkedin-dms' },
    { key: 'close', label: 'Pilot, payment, won', what: 'A yes starts the free pilot; day 5 sends its real numbers and the pay links; a payment marks it won and keeps it running.', on: !!close.is_on, ready: !!crm, missing: 'The demo engine is not running on the server.', href: '' },
    { key: 'pay', label: 'Payments recorded', what: 'Your payment service tells the website about each payment: paste the payment address below into it once. No payment yet = shown as off.', on: Number(pay.n) > 0, ready: true, missing: '', href: '' },
  ];
}

/** The one switch: every part on (or off). Parts that still miss something stay idle until it is added. */
export async function setAllAuto(on: boolean): Promise<void> {
  await db().query('UPDATE finder_settings SET autopilot_on = $1 WHERE id = 1', [on]);
  await db().query('UPDATE call_settings SET is_on = $1, demo_auto = $1 WHERE id = 1', [on]);
  await db().query('UPDATE deal_settings SET auto_send = $1 WHERE id = 1', [on]);
  await db().query('UPDATE li_settings SET is_on = $1, invite_on = $1 WHERE id = 1', [on]);
  await db().query('UPDATE close_settings SET is_on = $1 WHERE id = 1', [on]);
}
