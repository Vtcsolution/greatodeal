'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ExternalLink, Flame, Linkedin, Mail, MessageCircle, Phone } from 'lucide-react';
import { companyFinderApi } from '@/lib/api';
import { useNotifications } from '@/context/NotificationContext';

export interface HotContact {
  source: 'company' | 'linkedin';
  id: string;
  name: string;
  place: string;
  details: { phones: string[]; emails: string[]; links: string[] };
  sharedAt: string;
  link: string;
}

const digits = (p: string) => p.replace(/[^\d+]/g, '');
const waOf = (p: string) => p.replace(/\D/g, '').replace(/^00/, '');

function ago(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** The leads who gave a phone, an email or a profile; reloaded when a new notification comes in. */
export function useHotContacts() {
  const [list, setList] = useState<HotContact[]>([]);
  const { ringTick } = useNotifications();
  const load = useCallback(() => {
    companyFinderApi.hotContacts().then((r) => setList(r.data.data || [])).catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load, ringTick]);
  return { list, load };
}

/** A strip at the top of every admin page while someone who shared their contact waits for us. */
export function HotContactsBanner() {
  const { list } = useHotContacts();
  if (!list.length) return null;
  const first = list[0];
  return (
    <Link href="/admin/dashboard/replies?tab=contact"
      className="flex items-center gap-3 px-4 py-2.5 bg-amber-500/15 border-b border-amber-400/40 text-amber-100 hover:bg-amber-500/20 transition-colors">
      <Flame className="w-5 h-5 text-amber-400 shrink-0" />
      <span className="text-sm sm:text-[15px]">
        <b>{list.length === 1 ? `${first.name} shared their contact` : `${list.length} leads shared their contact`}</b>
        <span className="text-amber-100/80"> {list.length === 1 ? `(${ago(first.sharedAt)}).` : `(newest: ${first.name}, ${ago(first.sharedAt)}).`} Contact them now.</span>
      </span>
      <span className="ml-auto text-sm font-medium text-amber-300 shrink-0">Open</span>
    </Link>
  );
}

/** The full list, with one-tap call, WhatsApp and email, and "I contacted them". */
export function HotContactsPanel() {
  const { list, load } = useHotContacts();
  const [busy, setBusy] = useState('');
  if (!list.length) return null;
  const done = async (h: HotContact) => {
    setBusy(h.id);
    try {
      await companyFinderApi.contactDone(h.source, h.id);
      load();
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="rounded-2xl border-2 border-amber-400/60 bg-amber-500/[0.07] p-4 sm:p-6 mb-6 sm:mb-8">
      <h2 className="font-semibold text-amber-200 text-base sm:text-lg flex items-center gap-2 mb-1">
        <Flame className="w-5 h-5 text-amber-400" /> Hot leads: they shared their contact ({list.length})
      </h2>
      <p className="text-sm text-white/60 mb-4">They gave a phone number, an email or a profile. Reach them today, then press &quot;I contacted them&quot;.</p>
      <ul className="space-y-3">
        {list.map((h) => (
          <li key={`${h.source}-${h.id}`} className="rounded-xl bg-[#161616] border border-white/10 p-3 sm:p-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <Link href={h.link} className="font-semibold text-white hover:underline">{h.name}</Link>
              {h.place && <span className="text-sm text-white/50">{h.place}</span>}
              <span className="text-sm text-amber-300">{ago(h.sharedAt)}</span>
              {h.source === 'linkedin' && <span className="text-xs px-2 py-0.5 rounded-full border border-white/15 text-white/70 inline-flex items-center gap-1"><Linkedin className="w-3 h-3" /> LinkedIn</span>}
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {h.details.phones.map((p) => (
                <span key={p} className="inline-flex gap-2">
                  <a href={`tel:${digits(p)}`} className="h-9 px-3 rounded-lg bg-[#3d8547] text-white text-sm inline-flex items-center gap-1.5"><Phone className="w-4 h-4" /> {p}</a>
                  <a href={`https://wa.me/${waOf(p)}`} target="_blank" rel="noreferrer" className="h-9 px-3 rounded-lg border border-white/15 text-white/90 text-sm inline-flex items-center gap-1.5"><MessageCircle className="w-4 h-4" /> WhatsApp</a>
                </span>
              ))}
              {h.details.emails.map((e) => (
                <a key={e} href={`mailto:${e}`} className="h-9 px-3 rounded-lg border border-white/15 text-white/90 text-sm inline-flex items-center gap-1.5"><Mail className="w-4 h-4" /> {e}</a>
              ))}
              {h.details.links.map((l) => (
                <a key={l} href={l} target="_blank" rel="noreferrer" className="h-9 px-3 rounded-lg border border-white/15 text-white/90 text-sm inline-flex items-center gap-1.5 max-w-full truncate"><ExternalLink className="w-4 h-4 shrink-0" /> {l.replace(/^https?:\/\/(www\.)?/, '')}</a>
              ))}
              <button disabled={busy === h.id} onClick={() => done(h)} className="h-9 px-3 rounded-lg border border-amber-400/50 text-amber-200 text-sm inline-flex items-center gap-1.5 ml-auto disabled:opacity-50">
                <Check className="w-4 h-4" /> I contacted them
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
