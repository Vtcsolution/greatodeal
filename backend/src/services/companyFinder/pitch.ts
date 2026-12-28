import { Signals } from './siteExtract';

/** Builds the exact email a company gets: subject, plain text, HTML, footer and tracking. */

export interface PitchSettings {
  subject: string;
  body: string;
  followUpBody: string;
  /** Required by law in most countries, and shown in every footer. */
  postalAddress: string;
}

export interface PitchCompany {
  name: string;
  nameProvisional: boolean;
  town: string;
  businessType: string;
  domainKey: string;
  email: string;
  unsubToken: string;
  signals: Signals | null;
}

export interface TrackedLink {
  id: string;
  url: string;
}

export interface BuiltEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The real addresses behind the tracked links. Clicks only ever go to these. */
  links: TrackedLink[];
  headers: Record<string, string>;
}

export const DEFAULT_SUBJECT = '{company}: enquiries that arrive after closing time';
export const DEFAULT_BODY = [
  'Hi,',
  '',
  'I had a look at the {company} website and noticed it does not have {missing} yet.',
  '',
  'Many customers now call or message in the evening and at weekends, and they often go with the business that answers first. An enquiry that waits until the next morning may already be booked somewhere else.',
  '',
  'We build AI assistants for {type} that close this gap:',
  '- they answer calls, website chat and WhatsApp in seconds, day and night',
  '- they take bookings and send reminders',
  '- they follow up with every new enquiry, so none is forgotten',
  '',
  'Your team keeps doing its work and the assistant handles the repeat questions. Setup takes a few days and your website stays as it is.',
  '',
  'Can I send you a short demo made for {company}, so you can see it answer as your own business? A one-line reply is enough.',
  '',
  'Zia Shafique',
  'Greatodeal',
  'https://greatodeal.com',
].join('\n');
export const DEFAULT_FOLLOW_UP = [
  'Hi,',
  '',
  'I wrote a few days ago about an AI assistant that answers enquiries for {company} day and night. I know inboxes get busy, so this is my one and only follow-up.',
  '',
  'If you would like to see it, just reply and I will send a short demo made for {company}. If not, no problem at all.',
  '',
  'Zia Shafique',
  'Greatodeal',
  'https://greatodeal.com',
].join('\n');

// What each kind of business calls itself in a sentence ("We set this up for dental practices").
const TYPE_WORDS: Record<string, string> = {
  clinic: 'clinics', dental: 'dental practices', salon: 'salons and spas', real_estate: 'estate agencies',
  car: 'car dealers and garages', law: 'law firms', gym: 'gyms', restaurant: 'restaurants', hotel: 'hotels',
  home_services: 'home service businesses', call_center: 'call centers',
};

/**
 * Kinds of business that get their own pitch instead of the one on the email settings, because the
 * usual one (enquiries after closing time, online booking) does not fit them at all.
 */
export const TYPE_PITCH: Record<string, { subject: string; body: string; followUpBody: string }> = {
  call_center: {
    subject: '{company}: who listens to your call recordings?',
    body: [
      'Hi,',
      '',
      'A quick question for {company}: who checks your call recordings and call data today, and how do you decide which lead is hot?',
      '',
      'Most call centers pay a person to listen to calls by hand. Only a small part of the calls ever gets checked, the notes are thin, and hot leads go cold while they wait. Many leads are also called when they are busy or out of the office, so nobody picks up.',
      '',
      'We build AI calling agents for call centers that do this by themselves:',
      '- they call your leads at each lead\'s best time and talk like a person',
      '- every call is recorded, written out, summed up and scored hot, warm or cold, with the reason',
      '- follow-ups by call, email and WhatsApp go out on time, by themselves',
      '- you get a notice the moment a lead turns hot or a deal closes',
      '',
      'Your own team then spends its time on the hot leads and on closing.',
      '',
      'Can I set up a short free demo for {company}, so you can hear the agent call and see the summary and the score? A one-line reply is enough.',
      '',
      'Zia Shafique',
      'Greatodeal',
      'https://greatodeal.com',
    ].join('\n'),
    followUpBody: [
      'Hi,',
      '',
      'I wrote a few days ago about AI agents that call your leads at their best time, record and sum up every call, and tell you which leads are hot. I know inboxes get busy, so this is my one and only follow-up.',
      '',
      'If you would like to hear one working, just reply and I will set up a short free demo for {company}. If not, no problem at all.',
      '',
      'Zia Shafique',
      'Greatodeal',
      'https://greatodeal.com',
    ].join('\n'),
  },
};

/** The pitch a company gets: its own kind's pitch when there is one, else the one on the email settings. */
export function pitchFor(businessType: string, settings: PitchSettings): PitchSettings {
  const own = TYPE_PITCH[businessType];
  return own ? { ...settings, ...own } : settings;
}
// Businesses where taking a booking matters more than chatting.
const BOOKING_FIRST = new Set(['clinic', 'dental', 'salon', 'gym', 'restaurant', 'hotel']);

export const typeWords = (businessType: string) => TYPE_WORDS[businessType] || 'local businesses';

/** The first thing the website lacks, in words that fit "it does not have ... yet". */
export function missingText(signals: Signals | null, businessType: string): string {
  const fallback = 'a quick way to answer new enquiries';
  if (!signals) return fallback;
  const gaps: Array<[boolean, string]> = BOOKING_FIRST.has(businessType)
    ? [[signals.booking, 'online booking'], [signals.liveChat, 'a live chat'], [signals.whatsappButton, 'a WhatsApp button']]
    : [[signals.liveChat, 'a live chat'], [signals.whatsappButton, 'a WhatsApp button'], [signals.booking, 'online booking']];
  const gap = gaps.find(([has]) => !has);
  return gap ? gap[1] : fallback;
}

export function placeholders(c: PitchCompany): Record<string, string> {
  const domain = c.domainKey.split('/')[0];
  return {
    company: c.nameProvisional || !c.name ? domain || 'your business' : c.name,
    town: c.town || 'your area',
    type: typeWords(c.businessType),
    missing: missingText(c.signals, c.businessType),
  };
}

export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(company|town|type|missing)\}/g, (_, key: string) => values[key] ?? '');
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const URL_RX = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g;

export interface BuildOptions {
  kind: 'first' | 'followup';
  /** Random id of this email. Empty for previews and tests: nothing is tracked then. */
  trackId: string;
  /** Public address of the tracking endpoints, e.g. https://api.greatodeal.com/api/company-mail */
  baseUrl: string;
  /** For a follow-up: the subject of the first email. */
  firstSubject?: string;
}

export function buildEmail(company: PitchCompany, settings: PitchSettings, options: BuildOptions): BuiltEmail {
  const values = placeholders(company);
  const firstSubject = fillTemplate(settings.subject || DEFAULT_SUBJECT, values).replace(/\s+/g, ' ').trim();
  const subject = options.kind === 'followup' ? `Re: ${options.firstSubject || firstSubject}` : firstSubject;
  const body = fillTemplate(options.kind === 'followup' ? settings.followUpBody || DEFAULT_FOLLOW_UP : settings.body || DEFAULT_BODY, values).trim();

  const unsubscribeUrl = `${options.baseUrl}/u/${company.unsubToken}`;
  const address = settings.postalAddress.replace(/\s*\n\s*/g, ', ').trim();

  // Links in the text are sent through our own redirect so a click can be
  // counted. The real address is stored with the email, never put in the link.
  const links: TrackedLink[] = [];
  const htmlBody = escapeHtml(body)
    .replace(URL_RX, (shown) => {
      const url = shown.replace(/&amp;/g, '&');
      if (!options.trackId) return `<a href="${shown}">${shown}</a>`;
      const id = `l${links.length + 1}`;
      links.push({ id, url });
      return `<a href="${options.baseUrl}/c/${options.trackId}/${id}">${shown}</a>`;
    })
    .replace(/\n/g, '<br>\n');

  const pixel = options.trackId ? `<img src="${options.baseUrl}/o/${options.trackId}.gif" width="1" height="1" alt="" style="border:0">` : '';
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#111827">',
    htmlBody,
    '<br><br>',
    '<div style="font-size:12px;color:#6b7280;border-top:1px solid #e5e7eb;padding-top:10px">',
    `Greatodeal, ${escapeHtml(address)}<br>`,
    `Not interested? <a href="${unsubscribeUrl}" style="color:#6b7280">Unsubscribe with one click</a> and you will not hear from us again.`,
    '</div>',
    pixel,
    '</div>',
  ].join('\n');

  const text = `${body}\n\n--\nGreatodeal, ${address}\nUnsubscribe with one click: ${unsubscribeUrl}\n`;

  return {
    to: company.email,
    subject,
    text,
    html,
    links,
    headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}
