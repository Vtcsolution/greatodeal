// Shared looks and small helpers for the "Find companies" admin pages.
import { countryCodes } from '@/lib/countryCodes';

const field = 'w-full bg-[#141410] border border-[#4d4a40] text-sm font-medium text-[#f6f4ee] placeholder-[#8c8779] outline-none focus:border-[#3d8547] transition-colors [color-scheme:dark]';
export const input = `${field} h-10 px-3.5 rounded-full`;
export const textarea = `${field} px-3.5 py-2.5 rounded-2xl font-normal`;
export const label = 'block text-[13px] font-medium text-[#e2ded2] mb-1.5';
export const panel = 'bg-[#201f1a]/60 rounded-[20px] border border-[#3a372f]';
export const primaryButton = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 bg-[#3d8547] border border-[#3d8547] text-white text-[13px] font-medium rounded-full whitespace-nowrap hover:bg-[#46964f] transition-colors disabled:opacity-40';
export const plainButton = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 border border-[#4d4a40] text-[#f6f4ee] text-[13px] font-medium rounded-full whitespace-nowrap hover:bg-white/[0.06] transition-colors disabled:opacity-40';
export const errorBox = 'flex items-start gap-3 px-3.5 py-3 bg-red-500/[0.07] border border-red-500/25 rounded-xl text-sm text-[#e0705f]';
export const noteBox = 'px-3 py-2 bg-[#c9a13b]/10 border border-[#c9a13b]/40 rounded-xl text-[13px] text-[#e2ded2]';
export const chip = (active: boolean) =>
  `inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] font-medium border whitespace-nowrap transition-colors ${active ? 'bg-[#3d8547] border-[#3d8547] text-white' : 'border-[#4d4a40] text-[#f6f4ee] hover:bg-white/[0.06]'}`;

export interface Option {
  id: string;
  label: string;
}

export interface SourceOption extends Option {
  needsKey: boolean;
  note: string;
  ready: boolean;
}

export const COUNTRY_NAMES: string[] = Array.from(new Set(countryCodes.map((c) => c.name)));

export interface Signals {
  liveChat: boolean;
  booking: boolean;
  whatsappButton: boolean;
  contactForm: boolean;
  platform: string;
}

export interface CompanyRow {
  id: string;
  name: string;
  address: string;
  town: string;
  country: string;
  phone: string;
  website: string;
  email: string;
  whatsapp: string;
  businessType: string;
  siteStatus: 'pending' | 'read' | 'no_website' | 'unreachable' | 'blocked';
  siteError: string;
  signals: Signals | null;
  socials: Record<string, string> | null;
  putAside: boolean;
  unsubscribed: boolean;
  sources: { source: string }[];
  sendState: 'none' | 'queued' | 'sending' | 'failed';
  sendAt: string | null;
  sendMode: 'now' | 'at' | 'best';
  sendError: string;
  queuedBy: string;
  cannotEmail?: string;
  emailedAt: string | null;
  followUpState: 'none' | 'queued' | 'sending' | 'sent' | 'failed';
  followUpAt: string | null;
  followUpSentAt: string | null;
  followUpError: string;
  opens: number;
  firstOpenedAt: string | null;
  clicks: number;
  firstClickedAt: string | null;
  result: string;
  domainKey?: string;
  timeZone?: string;
  bestEmailAt?: string;
  bestCallAt?: string;
  emailNow?: boolean;
  callNow?: boolean;
  whatsappText?: string;
  whatsappSentAt?: string | null;
}

/** The numbers above the list. */
export interface Counts {
  toSend: number;
  ready: number;
  queued: number;
  failed: number;
  putAside: number;
  reading: number;
  whatsappOnly: number;
  noWebsite: number;
  siteClosed: number;
  noEmail: number;
  emailed: number;
  sentToday: number;
  autopilotWaiting: number;
  nextSendAt: string | null;
  callNow: number;
  emailNow: number;
  countries: Array<{ country: string; n: number }>;
  sentFrom: string;
}

export const RADIUS_CHOICES = [5, 10, 15, 25, 50];

/** "Fri 11 Dec, 18:06" in the given time zone (the browser's own when none is given). */
export function clock(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return '';
  const date = typeof value === 'string' ? new Date(value) : value;
  const options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  try {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(date).replace(/,? (\d\d:\d\d)$/, ', $1');
  } catch {
    return new Intl.DateTimeFormat('en-GB', options).format(date);
  }
}

/** "Europe/London" -> "London". */
export const zoneCity = (timeZone?: string) => (timeZone || '').split('/').pop()?.replace(/_/g, ' ') || '';

export const when = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export const apiMessage = (err: unknown, fallback: string) => (err as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

export const siteLink = (website: string) => (/^https?:\/\//i.test(website) ? website : `https://${website}`);
export const siteLabel = (website: string) => website.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
