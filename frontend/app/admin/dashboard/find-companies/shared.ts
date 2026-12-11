// Shared looks and small helpers for the "Find companies" admin pages.
import { countryCodes } from '@/lib/countryCodes';

export const input = 'w-full px-4 py-3 bg-[#0D0D0D] border border-white/10 rounded-xl text-sm text-white placeholder-white/30 outline-none focus:border-[#6EE7B7]/40 focus:ring-2 focus:ring-[#6EE7B7]/20 transition-all';
export const label = 'block text-xs font-medium text-white/50 mb-2';
export const panel = 'bg-[#161616] rounded-2xl border border-white/10';
export const primaryButton = 'flex items-center justify-center gap-2 px-5 py-3 bg-gradient-to-r from-[#6EE7B7] to-[#3B82F6] text-[#0D0D0D] font-semibold text-sm rounded-xl hover:opacity-90 transition-all disabled:opacity-40';
export const plainButton = 'flex items-center justify-center gap-2 px-4 py-3 bg-white/[0.04] border border-white/10 text-white text-sm font-medium rounded-xl hover:border-[#6EE7B7]/40 transition-all disabled:opacity-40';
export const errorBox = 'flex items-start gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-sm text-red-300';
export const chip = (active: boolean) =>
  `px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${active ? 'bg-[#6EE7B7]/10 border-[#6EE7B7]/40 text-[#6EE7B7]' : 'bg-white/[0.03] border-white/10 text-white/60 hover:text-white'}`;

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
}

export const when = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export const apiMessage = (err: unknown, fallback: string) => (err as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

export const siteLink = (website: string) => (/^https?:\/\//i.test(website) ? website : `https://${website}`);
export const siteLabel = (website: string) => website.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
