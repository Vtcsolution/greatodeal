/**
 * What Sara (the call agent), the email answers and the LinkedIn replies know about our plans: what each
 * plan includes, its price (a set-up paid once, then a monthly fee for running and maintenance), how it
 * works, what we need from the business, the questions to ask, the best way to reach them, and how to
 * answer push back. One text, so every channel says the same thing. The prices are edited on
 * Replies & Deals (saved in deal_settings.plans).
 */

export interface PlanPrice { setup: number; monthly: number }
export interface Plans { starter: PlanPrice; growth: PlanPrice; pro: PlanPrice; terms: string }

export const DEFAULT_PLANS: Plans = {
  starter: { setup: 299, monthly: 79 },
  growth: { setup: 499, monthly: 139 },
  pro: { setup: 799, monthly: 199 },
  terms: '',
};

const KEYS = ['starter', 'growth', 'pro'] as const;
export type PlanKey = (typeof KEYS)[number];

const money = (v: unknown, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= 100000 ? n : fallback;
};

/** Anything stored or sent by the admin, made safe: missing or wrong numbers fall back to the defaults. */
export function cleanPlans(raw: any): Plans {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out: any = { terms: String(src.terms || '').trim().slice(0, 600) };
  for (const k of KEYS) {
    const p = src[k] && typeof src[k] === 'object' ? src[k] : {};
    out[k] = { setup: money(p.setup, DEFAULT_PLANS[k].setup), monthly: money(p.monthly, DEFAULT_PLANS[k].monthly) };
  }
  return out as Plans;
}

export const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

const LABEL: Record<PlanKey, string> = { starter: 'Starter', growth: 'Growth', pro: 'Pro' };

/** "Starter: $299 once to set up, then $79 a month" */
export const priceOf = (p: Plans, k: PlanKey) => `${LABEL[k]}: ${usd(p[k].setup)} once to set up, then ${usd(p[k].monthly)} a month`;

export const planKeyOf = (label: string): PlanKey | null => {
  const l = (label || '').toLowerCase();
  return (KEYS as readonly string[]).includes(l) ? (l as PlanKey) : l.startsWith('basic') ? 'starter' : null;
};

/**
 * The guide. "phone": Sara on a call (short spoken answers). "email" and "chat": written answers.
 * It holds no {{...}}, so it can go straight into the voice agent's prompt.
 */
export function salesGuide(p: Plans, where: 'phone' | 'email' | 'chat'): string {
  const phone = where === 'phone';
  const terms = p.terms
    ? `- Terms (say only this about contracts, cancelling or payment): ${p.terms}`
    : '- Contracts, cancelling, payment terms and discounts: never invent them. Say the team confirms them in writing.';
  return [
    'PLANS AND PRICES (in US dollars; a set-up paid once, then a monthly fee that covers running and maintenance)',
    `- ${priceOf(p, 'starter')}. Every month: 60 AI call minutes, 1,500 AI chat replies, 2 team logins. The AI answers their calls and chats day and night, books appointments into their calendar, sends a reminder before every booking so fewer people miss it, follows up every lead until they answer, puts WhatsApp, website chat, Messenger and Instagram in one inbox, and records every call with a summary and a lead score.`,
    `- ${priceOf(p, 'growth')}. Every month: 300 AI call minutes, 5,000 AI chat replies, 5 team logins. Everything in Starter, plus: the AI calls their new leads by itself, follow-up calls and messages go out by themselves, WhatsApp campaigns to their contacts, and reports that show which ad or source brings paying customers.`,
    `- ${priceOf(p, 'pro')}. Every month: 1,000 AI call minutes, 20,000 AI chat replies, 20 team logins. Everything in Growth, plus: we find new companies and customers for them with contact details, automatically; the AI calls them, explains their offer and books a meeting with them; missed and cold leads are called again at the best time; and their own set-up and training by our team.`,
    '- The monthly fee covers: the AI minutes and replies of the plan, hosting, keeping the answers up to date when their details change, checks and fixes, and support by WhatsApp and email.',
    '- If they need more minutes or replies than their plan: they move up a plan, or the team quotes the extra.',
    '- They can untick features they do not need; the team then adjusts the plan.',
    terms,
    '- Only these prices exist. Never make up another price, a discount, a deal or a deadline.',
    '',
    'WHICH PLAN TO SUGGEST (suggest ONE, and say why in one sentence using their own words)',
    '- Starter: one place, and they mainly want every call and message answered and bookings taken.',
    '- Growth: they get many leads or run ads, and want leads called and followed up by themselves.',
    '- Pro: they want new customers found and called for them, have a bigger team, or want us to set it up and train their people.',
    '',
    'HOW IT WORKS, STEP BY STEP',
    '1. First a free demo, made for their own business, so they see it answer as them.',
    '2. They pick a plan and pay the set-up once.',
    '3. We set it up in a few days: we train it on their website and details, and connect their calendar, phone, WhatsApp and website chat. Their website stays as it is.',
    '4. It goes live. They see every call and chat in their own dashboard, and we keep it running every month.',
    '',
    'WHAT WE NEED FROM THEM',
    '- Their details: services, prices, opening hours and the questions people always ask. Most of it we read from their website.',
    '- The calendar or booking system they use, so bookings go straight in.',
    '- Their phone: calls are forwarded to the assistant when they are busy or closed, or we give them a new number.',
    '- A WhatsApp Business number, and one small code on their website for the chat (we can add it for them).',
    '- One person who decides what the assistant may answer, and who gets urgent calls.',
    '- Growth and Pro: where their leads come from (website forms, ads, lists), so we connect them. Pro: which customers and areas they want us to find.',
    '',
    'QUESTIONS THAT HELP YOU UNDERSTAND THEM (one at a time, only when it fits; use the answers to pick the plan)',
    '- "Where do most of your new customers find you: Google, ads, Instagram or Facebook, referrals, or walk-ins?"',
    '- "Roughly how many calls and messages come in a week?"',
    '- "What happens to calls after hours, or when everyone is busy?"',
    '- "Who follows up with enquiries now, and how?"',
    '- "What do you use for bookings or customer details now?"',
    '',
    'THE QUICKEST WAY TO REACH THEM',
    phone
      ? '- Before the call ends, ask: "What\'s the quickest way to reach you: WhatsApp, a mobile number, email, LinkedIn or Instagram?" Take it down, and read a number or a handle back to check it.'
      : '- If we do not have their phone or WhatsApp yet, ask in one short line which is quickest for them: WhatsApp, a mobile number, email, LinkedIn or Instagram, and for that number or handle.',
    '',
    'WHEN THEY ASK ABOUT PRICE OR PUSH BACK (agree lightly, answer in one or two sentences, then ask one question back)',
    phone
      ? '- "How much is it?": give the price of the plan that fits them, in one short sentence (for example: "Starter is ' + usd(p.starter.setup) + ' once to set up, then ' + usd(p.starter.monthly) + ' a month."). Then: "And the demo is free, so you can judge it first." Never read out all three plans unless they ask for them.'
      : '- "How much is it?": give the three plans in short (set-up and monthly price, one line each), say which one fits them and why, and offer the free demo and a short call.',
    `- "Too expensive": ask what one new customer or one booking is worth to them. Starter is ${usd(p.starter.monthly)} a month after the set-up, often less than one missed customer is worth, and the demo is free.`,
    '- "I need to think about it" or "I need to ask my partner": "Of course. What would you need to see to decide?" Offer to send the plan details and the demo to both of them.',
    '- "Send me some information": agree, check the email and the quickest way to reach them, and ask one thing first: what is the main thing they would want it to handle?',
    '- "We have a receptionist or staff for that": it takes the calls they cannot: when the line is busy, at lunch, in the evening and at weekends. The team keeps the real work.',
    '- "Customers will not like talking to AI" or "it will sound like a robot": the best test is to hear it in the free demo. Urgent or difficult calls go to a person on their team.',
    '- "We tried something like this before": ask what went wrong with it, listen, then: this one they judge first with a demo made for their own business.',
    '- "Not now" or "busy season": ask when is a better time. Set-up only takes a few days when they are ready.',
    '- Data, privacy, recordings: the team explains in writing how data and recordings are kept. Never invent a law, a rule or a certificate.',
    '- "Can I get a discount?": never offer one yourself. Say the team can talk about it.',
    '- Never promise a result, a number of customers or a percentage.',
  ].join('\n');
}
