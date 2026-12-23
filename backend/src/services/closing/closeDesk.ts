import crypto from 'crypto';
import { db } from '../../config/pg';
import { notify } from '../../utils/notify';
import { sendWhatsAppAlert } from '../../utils/whatsapp';
import { crmReady, outside as callOutside } from '../companyFinder/callAgent';
import { dealOutside, getDealSettings } from '../companyFinder/dealDesk';
import { closeHooks } from './hooks';
import { DEFAULT_PLANS, planKeyOf, PlanKey, usd } from '../companyFinder/salesPlaybook';

/**
 * Closing by itself, from demo to paid client:
 *   1. every demo that was sent becomes a deal (email demos and LinkedIn demos alike);
 *   2. a "yes" (in an email, a LinkedIn chat, or a plan asked for inside the demo) starts a free pilot: the demo
 *      workspace goes live on a plan for some days, and an email gives the website code and the dashboard;
 *   3. two days before the pilot ends, its real numbers and the plans with their pay links; on the last day a reminder;
 *   4. a payment (from the payment service's notice, or marked by hand) makes it won and keeps the plan running a
 *      month at a time; an unpaid pilot is closed as lost three days after it ended.
 * Nothing starts while the switch is off, except that a payment is always recorded.
 */

const DAY = 24 * 3600 * 1000;
const PAID_DAYS = 30;
const PLAN_KEYS = ['starter', 'growth', 'pro'];

export interface CloseSettings { isOn: boolean; pilotPlan: string; pilotDays: number; payToken: string }
export interface Plan { key: string; label: string; price: number; features: string[]; pay_link: string; setup?: number; monthly?: number }

export const closeOutside = {
  crm: (method: string, path: string, body?: unknown) => callOutside.crm(method, path, body),
  crmReady: () => crmReady(),
  /** An email in the company's own thread when there is one, else a plain email. Returns why not, or ''. */
  send: async (deal: any, subject: string, text: string): Promise<string> => {
    if (!deal.email) return 'No email for this deal.';
    if (deal.company_id) return dealOutside.send(Number(deal.company_id), deal.email, subject, text);
    try {
      const html = text.split('\n').map((l) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('<br>');
      await callOutside.mail({ to: deal.email, subject, html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">${html}</div>`, text, headers: {} });
      return '';
    } catch (err) {
      return (err instanceof Error ? err.message : 'The email could not be sent.').slice(0, 200);
    }
  },
  tell: (title: string, message: string, meta: Record<string, unknown> = {}) => notify('new_lead', title, message, undefined, { page: 'growth', ...meta }),
  whatsapp: (text: string) => sendWhatsAppAlert(text),
};

/* ---------- settings ---------- */

export async function getCloseSettings(): Promise<CloseSettings> {
  let r = (await db().query('SELECT * FROM close_settings WHERE id = 1')).rows[0] || {};
  if (!r.pay_token) {
    const token = crypto.randomBytes(24).toString('hex');
    await db().query(`UPDATE close_settings SET pay_token = $1 WHERE id = 1 AND pay_token = ''`, [token]);
    r = (await db().query('SELECT * FROM close_settings WHERE id = 1')).rows[0] || {};
  }
  return { isOn: !!r.is_on, pilotPlan: PLAN_KEYS.includes(r.pilot_plan) ? r.pilot_plan : 'starter', pilotDays: Number(r.pilot_days) || 7, payToken: String(r.pay_token || '') };
}

export async function saveCloseSettings(p: Partial<CloseSettings>): Promise<CloseSettings> {
  if (p.isOn !== undefined) await db().query('UPDATE close_settings SET is_on = $1 WHERE id = 1', [!!p.isOn]);
  if (p.pilotPlan !== undefined && PLAN_KEYS.includes(p.pilotPlan)) await db().query('UPDATE close_settings SET pilot_plan = $1 WHERE id = 1', [p.pilotPlan]);
  if (p.pilotDays !== undefined) await db().query('UPDATE close_settings SET pilot_days = $1 WHERE id = 1', [Math.max(3, Math.min(30, Math.round(Number(p.pilotDays) || 7)))]);
  return getCloseSettings();
}

export async function newPayToken(): Promise<CloseSettings> {
  await db().query('UPDATE close_settings SET pay_token = $1 WHERE id = 1', [crypto.randomBytes(24).toString('hex')]);
  return getCloseSettings();
}

/** The pay link of each plan, kept in the demo engine (it also shows them on each live workspace's Plan page). */
export async function savePayLinks(links: Record<string, unknown>): Promise<void> {
  const values: Record<string, string> = {};
  for (const k of PLAN_KEYS) {
    const v = String(links[k] ?? '').trim();
    if (!v) continue;
    if (!/^https:\/\/\S+$/i.test(v)) throw new Error(`The ${k} link must start with https://`);
    values[`PAY_LINK_${k.toUpperCase()}`] = v.slice(0, 400);
  }
  if (Object.keys(values).length) await closeOutside.crm('PUT', '/connections/pay', { values });
}

const SHORT_FEATURES: Record<PlanKey, string[]> = {
  starter: ['AI answers calls and chats day and night', 'bookings and reminders', 'follow-up with every lead'],
  growth: ['everything in Starter', 'the AI calls new leads by itself', 'WhatsApp campaigns and reports'],
  pro: ['everything in Growth', 'we find new customers and the AI calls them', 'your own set-up and training'],
};

/** The plans with their pay links from the demo CRM, priced with the set-up and monthly fee from Replies & Deals. */
async function plans(): Promise<{ currency: string; plans: Plan[] }> {
  const ours = (await getDealSettings().catch(() => null))?.plans || DEFAULT_PLANS;
  let fromCrm: Plan[] = [];
  try {
    const p = await closeOutside.crm('GET', '/plans');
    fromCrm = Array.isArray(p?.plans) ? p.plans : [];
  } catch {
    fromCrm = [];
  }
  const keys: PlanKey[] = ['starter', 'growth', 'pro'];
  const list = keys.map((k) => {
    const crm = fromCrm.find((x) => planKeyOf(x.key) === k || planKeyOf(x.label) === k);
    return {
      key: k, label: crm?.label || k[0].toUpperCase() + k.slice(1), price: ours[k].monthly, setup: ours[k].setup, monthly: ours[k].monthly,
      features: crm?.features?.length ? crm.features : SHORT_FEATURES[k], pay_link: crm?.pay_link || '',
    };
  });
  return { currency: 'USD', plans: list };
}

/* ---------- deals ---------- */

/** Every demo sent by email or made in a LinkedIn chat becomes a deal, once. */
export async function syncDeals(): Promise<number> {
  const a = await db().query(
    `INSERT INTO deals (demo_id, company_id, call_id, name, email, created_at)
     SELECT DISTINCT ON (k.demo_id) k.demo_id, k.company_id, k.id, COALESCE(c.name, ''),
            lower(COALESCE(NULLIF(k.contact_email, ''), c.email, '')), COALESCE(k.demo_sent_at, now())
     FROM company_calls k LEFT JOIN companies c ON c.id = k.company_id
     WHERE k.demo_id IS NOT NULL AND k.demo_sent_at IS NOT NULL
     ORDER BY k.demo_id, k.id DESC
     ON CONFLICT (demo_id) DO NOTHING`
  );
  const b = await db().query(
    `INSERT INTO deals (demo_id, li_chat_id, name, email)
     SELECT DISTINCT ON (l.demo_id) l.demo_id, l.chat_id, COALESCE(NULLIF(l.company, ''), l.name), lower(l.email)
     FROM li_chats l WHERE l.demo_id IS NOT NULL ORDER BY l.demo_id, l.created_at DESC
     ON CONFLICT (demo_id) DO NOTHING`
  );
  return (a.rowCount || 0) + (b.rowCount || 0);
}

const dealById = async (id: number) => (await db().query('SELECT * FROM deals WHERE id = $1', [id])).rows[0];

const longDate = (d: Date | string) => new Date(typeof d === 'string' ? `${d.slice(0, 10)}T12:00:00Z` : d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function planLines(p: { currency: string; plans: Plan[] }): string {
  if (!p.plans.length) return 'Reply with "yes" and we send you the plans and the payment details.';
  const price = (x: Plan) => (x.monthly !== undefined ? `${usd(x.setup || 0)} once to set up, then ${usd(x.monthly)} a month` : `${x.price} ${p.currency} a month`);
  const lines = p.plans.map((x) => `- ${x.label}, ${price(x)}: ${(x.features || []).slice(0, 3).join('; ')}${x.pay_link ? `\n  Start it here: ${x.pay_link}` : ''}`);
  const anyLink = p.plans.some((x) => x.pay_link);
  return [...lines, '', anyLink ? 'Pay with the link of the plan you want and it keeps running without a break.' : 'Reply with the plan you want and we send the payment details the same day.'].join('\n');
}

async function signature(): Promise<{ signer: string; phone: string }> {
  const s = await getDealSettings();
  return { signer: s.signer || 'Zia Shafique', phone: s.whatsapp ? `+${s.whatsapp}` : '' };
}

/**
 * Starts the free pilot: the demo becomes live on a plan for some days, and its email goes out.
 * Returns why not, or ''.
 */
export async function startPilot(dealId: number, opts: { plan?: string; byHand?: boolean } = {}, now = new Date()): Promise<string> {
  const s = await getCloseSettings();
  if (!s.isOn && !opts.byHand) return 'Closing by itself is switched off.';
  const deal = await dealById(dealId);
  if (!deal) return 'Deal not found.';
  if (deal.stage !== 'demo' && !(opts.byHand && deal.stage === 'lost')) return deal.stage === 'pilot' ? 'The pilot is already running.' : 'This deal is past the pilot.';
  if (!deal.email) return 'There is no email to send the pilot to.';
  if (!(await closeOutside.crmReady())) return 'The demo engine is not running.';
  const plan = PLAN_KEYS.includes(opts.plan || '') ? (opts.plan as string) : s.pilotPlan;
  // taken first, so two "yes" at once never start it twice
  const taken = await db().query(`UPDATE deals SET stage = 'pilot', pilot_at = $2, plan = $3, updated_at = now() WHERE id = $1 AND stage IN ('demo', 'lost') RETURNING id`, [dealId, now.toISOString(), plan]);
  if (!taken.rows[0]) return 'The pilot is already running.';
  let live: any;
  try {
    live = await closeOutside.crm('POST', `/companies/${deal.demo_id}/plan`, { plan, days: s.pilotDays });
  } catch (err) {
    const why = `The pilot could not start: ${(err instanceof Error ? err.message : 'the demo engine did not answer').slice(0, 160)}`;
    await db().query(`UPDATE deals SET stage = $2, pilot_at = NULL, note = $3, updated_at = now() WHERE id = $1`, [dealId, deal.stage, why]);
    return why;
  }
  const until = String(live?.paid_until || new Date(now.getTime() + s.pilotDays * DAY).toISOString()).slice(0, 10);
  const { signer, phone } = await signature();
  const body = [
    'Hi,',
    '',
    `Great news: your assistant is now live for ${deal.name || 'your business'}, free for ${s.pilotDays} days, until ${longDate(until)}. It answers without the demo limits now.`,
    '',
    'To put it on your own website, paste this one line just before </body> on your site (or send it to whoever runs your website):',
    String(live?.widget || ''),
    '',
    live?.page ? `Your own page, to share or link from Google, Instagram and WhatsApp: ${live.page}` : '',
    live?.link ? `Your dashboard (one click, valid for 7 days): ${live.link}` : '',
    live?.login ? `Later, sign in at ${live.login} with ${live.email || deal.email}.` : '',
    'In the dashboard, Settings shows how to connect your WhatsApp Business number and your phone line, step by step.',
    '',
    `Every call and chat it handles shows in your dashboard. Two days before the pilot ends I will send you what it did, with the plans to keep it running.`,
    '',
    `Any question: just reply${phone ? `, or WhatsApp ${phone}` : ''}.`,
    '',
    signer,
    'Greatodeal',
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
  const why = await closeOutside.send(deal, `Your assistant is live for ${s.pilotDays} days`, body);
  await db().query(`UPDATE deals SET pilot_until = $2, note = $3, updated_at = now() WHERE id = $1`,
    [dealId, until, why ? `Pilot started, but its email did not go: ${why}` : `Pilot started on the ${plan} plan; its email went.`]);
  if (deal.li_chat_id) await db().query(`UPDATE li_chats SET stage = 'demo' WHERE chat_id = $1 AND stage NOT IN ('won')`, [deal.li_chat_id]);
  await closeOutside.tell(`${deal.name || 'A company'} started a free pilot`, `Live for ${s.pilotDays} days, until ${until}.${why ? ` The email did not go: ${why}` : ' The email with the website code and the dashboard went.'}`, { dealId: String(dealId) });
  closeOutside.whatsapp(`${deal.name || 'A company'} started a free ${s.pilotDays}-day pilot.${why ? ` Email failed: ${why}` : ''}`);
  return why;
}

/** The pilot's real numbers two days before it ends, and a reminder on its last day. */
export async function pilotEmails(now = new Date()): Promise<number> {
  const s = await getCloseSettings();
  if (!s.isOn) return 0;
  const before = Math.max(1, s.pilotDays - 2);
  const { rows } = await db().query(
    `SELECT * FROM deals WHERE stage = 'pilot' AND pilot_at IS NOT NULL AND email <> ''
       AND ((numbers_sent_at IS NULL AND pilot_at <= $1) OR (last_day_sent_at IS NULL AND pilot_until <= $2::date))
     ORDER BY pilot_at LIMIT 10`,
    [new Date(now.getTime() - before * DAY).toISOString(), now.toISOString().slice(0, 10)]
  );
  let sent = 0;
  const p = rows.length ? await plans() : { currency: 'AED', plans: [] };
  const { signer, phone } = await signature();
  for (const d of rows) {
    const lastDay = d.pilot_until && String(d.pilot_until instanceof Date ? d.pilot_until.toISOString() : d.pilot_until).slice(0, 10) <= now.toISOString().slice(0, 10);
    const until = String(d.pilot_until instanceof Date ? d.pilot_until.toISOString() : d.pilot_until || '').slice(0, 10);
    if (!d.numbers_sent_at && !lastDay) {
      let u: any = null;
      try {
        u = await closeOutside.crm('GET', `/companies/${d.demo_id}/usage?since=${encodeURIComponent(new Date(d.pilot_at).toISOString())}`);
      } catch { /* the email still goes, without numbers */ }
      const days = Math.max(1, Math.round((now.getTime() - new Date(d.pilot_at).getTime()) / DAY));
      const any = u && (u.calls || u.chats || u.leads || u.bookings);
      const numbers = !u ? '' : any
        ? [`In ${days} days your assistant handled:`, `- ${u.calls} calls (${u.call_minutes} minutes)`, `- ${u.chats} chats, with ${u.ai_replies} answers`, `- ${u.leads} new leads`, `- ${u.bookings} bookings`].join('\n')
        : `In ${days} days your assistant has not had a call or chat yet. Most often that is because it is not on the website or the phone line yet: paste the one line from my first email into your site, and it starts answering at once.`;
      const body = [
        'Hi,', '', numbers, '', `Your free pilot ends on ${longDate(until)}. To keep it running for ${d.name || 'your business'}, pick a plan:`, '',
        planLines(p), '', `Questions? Just reply${phone ? ` or WhatsApp ${phone}` : ''}.`, '', signer, 'Greatodeal',
      ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
      const why = await closeOutside.send(d, `${d.name || 'Your assistant'}: what it did in ${days} days`, body);
      await db().query(`UPDATE deals SET numbers_sent_at = $2, note = $3, updated_at = now() WHERE id = $1`, [d.id, now.toISOString(), why ? `The pilot numbers email did not go: ${why}` : 'Pilot numbers and plans sent.']);
      if (!why) sent += 1;
      continue;
    }
    if (!d.last_day_sent_at && lastDay) {
      const body = [
        'Hi,', '', `Your free pilot for ${d.name || 'your business'} ends today. If you would like the assistant to keep answering your calls and messages without a break:`, '',
        planLines(p), '', `If now is not the right time, no problem: just reply and tell me.`, '', signer, 'Greatodeal',
      ].join('\n');
      const why = await closeOutside.send(d, 'Your free pilot ends today', body);
      await db().query(`UPDATE deals SET last_day_sent_at = $2, numbers_sent_at = COALESCE(numbers_sent_at, $2), note = $3, updated_at = now() WHERE id = $1`,
        [d.id, now.toISOString(), why ? `The last-day email did not go: ${why}` : 'Last-day reminder sent.']);
      if (!why) sent += 1;
    }
  }
  return sent;
}

/** A pilot not paid three days after it ended is closed as lost (its workspace stops by itself on the plan's end). */
export async function closeUnpaid(now = new Date()): Promise<number> {
  const { rows } = await db().query(
    `UPDATE deals SET stage = 'lost', note = 'The pilot ended and was not paid.', updated_at = now()
     WHERE stage = 'pilot' AND pilot_until IS NOT NULL AND pilot_until < $1::date RETURNING id, name`,
    [new Date(now.getTime() - 3 * DAY).toISOString().slice(0, 10)]
  );
  for (const r of rows) await closeOutside.tell(`${r.name || 'A pilot'} ended without paying`, 'Closed as lost. You can start the pilot again from Growth plan → Deals.', { dealId: String(r.id) });
  return rows.length;
}

/* ---------- payments ---------- */

export interface Payment { ref: string; provider: string; email: string; amount: number; currency: string; plan: string }

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Reads a payment notice from a payment service (Stripe, PayPal, Paddle) or a plain one ({email, amount, currency,
 * plan, ref}, e.g. from Zapier or Make). Anything that is not a completed payment is null (and ignored).
 */
export function readPayment(b: any): Payment | null {
  if (!b || typeof b !== 'object') return null;
  // Stripe
  if (typeof b.type === 'string' && b.data?.object) {
    if (!['checkout.session.completed', 'invoice.paid', 'invoice.payment_succeeded', 'payment_intent.succeeded'].includes(b.type)) return null;
    const o = b.data.object;
    if (b.type === 'checkout.session.completed' && o.payment_status && o.payment_status !== 'paid') return null;
    const cents = o.amount_total ?? o.amount_paid ?? o.amount_received ?? o.amount ?? 0;
    return { ref: `stripe:${o.id || b.id}`, provider: 'stripe', email: String(o.customer_details?.email || o.customer_email || o.receipt_email || o.billing_details?.email || ''), amount: num(cents) / 100, currency: String(o.currency || '').toUpperCase(), plan: String(o.metadata?.plan || '') };
  }
  // PayPal
  if (typeof b.event_type === 'string' && b.resource) {
    if (!['PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.SALE.COMPLETED', 'CHECKOUT.ORDER.COMPLETED'].includes(b.event_type)) return null;
    const r = b.resource;
    const amt = r.amount || r.purchase_units?.[0]?.amount || {};
    return { ref: `paypal:${r.id || b.id}`, provider: 'paypal', email: String(r.payer?.email_address || r.payer?.payer_info?.email || ''), amount: num(amt.value ?? amt.total), currency: String(amt.currency_code || amt.currency || '').toUpperCase(), plan: String(r.custom_id || r.custom || '') };
  }
  // Paddle (Billing)
  if (typeof b.event_type === 'string' && b.data && (b.event_type === 'transaction.completed' || b.event_type === 'transaction.paid')) {
    const d = b.data;
    return { ref: `paddle:${d.id || b.event_id}`, provider: 'paddle', email: String(d.custom_data?.email || d.customer?.email || ''), amount: num(d.details?.totals?.total) / 100, currency: String(d.currency_code || d.details?.totals?.currency_code || '').toUpperCase(), plan: String(d.custom_data?.plan || '') };
  }
  if (typeof b.event_type === 'string') return null;
  // plain
  if (b.email || b.ref) {
    return { ref: `plain:${String(b.ref || `${b.email}:${b.amount}:${new Date().toISOString().slice(0, 13)}`)}`, provider: String(b.provider || 'other').slice(0, 30), email: String(b.email || ''), amount: num(b.amount), currency: String(b.currency || '').toUpperCase(), plan: String(b.plan || '') };
  }
  return null;
}

/** The plan a payment is for: the one named, else the one whose price matches, else the deal's own. */
function planFor(pay: Payment, deal: any, p: { plans: Plan[] }, fallback: string): string {
  const named = pay.plan.toLowerCase();
  if (PLAN_KEYS.includes(named)) return named;
  const byLabel = p.plans.find((x) => x.label.toLowerCase() === named);
  if (byLabel) return byLabel.key;
  // a payment of the monthly fee, the set-up, or both together
  const byPrice = p.plans.find((x) => [Number(x.price), x.setup, x.monthly, x.setup !== undefined && x.monthly !== undefined ? x.setup + x.monthly : undefined]
    .some((v) => v !== undefined && Math.abs(Number(v) - pay.amount) < 1));
  if (byPrice) return byPrice.key;
  return PLAN_KEYS.includes(deal?.plan) ? deal.plan : fallback;
}

/**
 * Records a payment (once per payment, by its reference), finds the deal by email (or the one given), keeps the
 * plan running a month more, and on the first payment marks the deal won and sends the welcome email.
 */
export async function recordPayment(pay: Payment, dealId: number | null = null, now = new Date()): Promise<{ state: 'won' | 'renewed' | 'unmatched' | 'seen'; dealId: number | null; note: string }> {
  const email = pay.email.trim().toLowerCase();
  const deal = dealId ? await dealById(dealId) : email
    ? (await db().query(`SELECT * FROM deals WHERE lower(email) = $1 ORDER BY (stage = 'pilot') DESC, (stage = 'won') DESC, id DESC LIMIT 1`, [email])).rows[0]
    : null;
  const added = await db().query(
    `INSERT INTO deal_payments (deal_id, ref, provider, email, amount, currency, plan, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (ref) DO NOTHING RETURNING id`,
    [deal?.id || null, pay.ref.slice(0, 200), pay.provider, email, pay.amount, pay.currency, pay.plan, now.toISOString()]
  );
  if (!added.rows[0]) return { state: 'seen', dealId: deal?.id || null, note: 'This payment was recorded already.' };
  const money = `${pay.amount ? `${pay.amount} ${pay.currency}`.trim() : 'A payment'}`;
  if (!deal) {
    await closeOutside.tell('Payment with no deal', `${money} from ${email || 'an unknown email'}. Open Growth plan → Deals and press "Mark paid" on the right deal.`);
    closeOutside.whatsapp(`Payment ${money} from ${email || 'unknown'}: no deal matched. Link it on Growth plan → Deals.`);
    return { state: 'unmatched', dealId: null, note: 'No deal has this email.' };
  }
  const s = await getCloseSettings();
  const p = await plans();
  const plan = planFor(pay, deal, p, s.pilotPlan);
  let until = '';
  let crmNote = '';
  try {
    const r = await closeOutside.crm('POST', `/companies/${deal.demo_id}/plan`, { plan, days: PAID_DAYS, extend: true });
    until = String(r?.paid_until || '').slice(0, 10);
  } catch (err) {
    crmNote = ` The plan could not be switched on in the workspace: ${(err instanceof Error ? err.message : 'no answer').slice(0, 120)}. Do it by hand.`;
  }
  const first = deal.stage !== 'won';
  await db().query(
    `UPDATE deals SET stage = 'won', won_at = COALESCE(won_at, $2), plan = $3, paid_until = COALESCE($4::date, paid_until), paid_total = paid_total + $5,
       currency = CASE WHEN $6 <> '' THEN $6 ELSE currency END, note = $7, updated_at = now() WHERE id = $1`,
    [deal.id, now.toISOString(), plan, until || null, pay.amount, pay.currency, `${first ? 'Won' : 'Renewed'}: ${money}, ${plan} plan${until ? ` until ${until}` : ''}.${crmNote}`]
  );
  if (deal.company_id) await db().query(`UPDATE companies SET result = 'won', updated_at = now() WHERE id = $1`, [deal.company_id]);
  if (deal.li_chat_id) await db().query(`UPDATE li_chats SET stage = 'won' WHERE chat_id = $1`, [deal.li_chat_id]);
  const label = p.plans.find((x) => x.key === plan)?.label || plan;
  const { signer, phone } = await signature();
  const body = first
    ? ['Hi,', '', `Thank you, your payment is in and ${deal.name || 'your business'} is now on the ${label} plan${until ? `, running until ${longDate(until)}` : ''}. The assistant keeps answering without a break.`, '',
      'Next steps, if not done yet:', '- Put the website line from my pilot email on your site', '- Connect your WhatsApp Business number and your phone line in the dashboard Settings', '- Add your team in the dashboard so they get the leads', '',
      `I will check in next week. Anything you need: just reply${phone ? ` or WhatsApp ${phone}` : ''}.`, '', signer, 'Greatodeal'].join('\n')
    : ['Hi,', '', `Thank you, your payment is in. The ${label} plan for ${deal.name || 'your business'} now runs${until ? ` until ${longDate(until)}` : ' another month'}.`, '', signer, 'Greatodeal'].join('\n');
  const why = await closeOutside.send(deal, first ? `Welcome to Greatodeal, ${deal.name || ''}`.trim() : 'Payment received, thank you', body);
  await closeOutside.tell(first ? `Deal won: ${deal.name || 'a company'}` : `Renewed: ${deal.name || 'a company'}`, `${money}, ${label} plan${until ? ` until ${until}` : ''}.${crmNote}${why ? ` The email did not go: ${why}` : ''}`, { dealId: String(deal.id) });
  closeOutside.whatsapp(`${first ? 'Deal won' : 'Renewed'}: ${deal.name || 'a company'}, ${money}, ${label} plan.`);
  return { state: first ? 'won' : 'renewed', dealId: deal.id, note: crmNote.trim() };
}

/** "Mark paid" on the admin, for a bank transfer or a payment the notice missed. */
export async function markPaid(dealId: number, input: { amount?: unknown; currency?: unknown; plan?: unknown }, now = new Date()) {
  const deal = await dealById(dealId);
  if (!deal) throw new Error('Deal not found.');
  return recordPayment({
    ref: `hand:${dealId}:${now.getTime()}`, provider: 'by hand', email: deal.email, amount: num(input.amount),
    currency: String(input.currency || 'AED').toUpperCase().slice(0, 6), plan: String(input.plan || ''),
  }, dealId, now);
}

export async function setDealStage(dealId: number, stage: 'lost' | 'demo'): Promise<void> {
  await db().query(`UPDATE deals SET stage = $2, note = $3, updated_at = now() WHERE id = $1 AND stage <> 'won'`, [dealId, stage, stage === 'lost' ? 'Closed by hand.' : 'Opened again by hand.']);
}

/* ---------- the hooks ---------- */

async function startFor(where: string, value: unknown, plan?: string): Promise<boolean> {
  await syncDeals();
  const deal = (await db().query(`SELECT id FROM deals WHERE ${where} = $1 AND stage = 'demo' ORDER BY id DESC LIMIT 1`, [value])).rows[0];
  if (!deal) return false;
  return (await startPilot(deal.id, { plan })) === '';
}

closeHooks.onStart = async (who) => {
  if (!(await getCloseSettings()).isOn) return false;
  if (who.companyId) return startFor('company_id', who.companyId);
  if (who.liChatId) return startFor('li_chat_id', who.liChatId);
  return false;
};

closeHooks.onPlanAsked = async (demoId, text) => {
  if (!(await getCloseSettings()).isOn) return;
  const m = /asked for the (\w+) plan/i.exec(text);
  const plan = m ? m[1].toLowerCase() : '';
  await startFor('demo_id', demoId, PLAN_KEYS.includes(plan) ? plan : undefined);
};

closeHooks.pilotLine = async () => {
  const s = await getCloseSettings();
  return s.isOn
    ? `- When they like the demo or want to go ahead, offer to put it live on their own website and phone line for ${s.pilotDays} days, free, no card needed. When they say yes to that, or to starting or buying, use intent "start": the pilot then starts by itself and its details go in a separate email, so your answer only thanks them and says the details follow in a minute.`
    : '';
};

/* ---------- the turn, and the admin's view ---------- */

let running = false;

export async function closeTick(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    await syncDeals();
    if (!(await getCloseSettings()).isOn) return;
    await pilotEmails(now);
    await closeUnpaid(now);
  } finally {
    running = false;
  }
}

export async function closeOverview(baseUrl: string) {
  await syncDeals();
  const s = await getCloseSettings();
  const [deals, pays, p] = await Promise.all([
    db().query(
      `SELECT d.id, d.demo_id, d.company_id, d.li_chat_id, d.name, d.email, d.stage, d.plan, d.pilot_at, to_char(d.pilot_until, 'YYYY-MM-DD') AS pilot_until,
              d.numbers_sent_at, d.won_at, to_char(d.paid_until, 'YYYY-MM-DD') AS paid_until, d.paid_total::float AS paid_total, d.currency, d.note, d.created_at, d.updated_at
       FROM deals d ORDER BY CASE d.stage WHEN 'pilot' THEN 0 WHEN 'demo' THEN 1 WHEN 'won' THEN 2 ELSE 3 END, d.updated_at DESC LIMIT 300`
    ),
    db().query(`SELECT id, deal_id, provider, email, amount::float AS amount, currency, plan, at FROM deal_payments ORDER BY at DESC LIMIT 50`),
    plans(),
  ]);
  return {
    settings: { isOn: s.isOn, pilotPlan: s.pilotPlan, pilotDays: s.pilotDays },
    payUrl: s.payToken ? `${baseUrl.replace(/\/+$/, '')}/api/closing/pay/${s.payToken}` : '',
    plans: p.plans.map((x) => ({ key: x.key, label: x.label, price: x.price, hasLink: !!x.pay_link })),
    currency: p.currency,
    deals: deals.rows,
    payments: pays.rows,
  };
}
