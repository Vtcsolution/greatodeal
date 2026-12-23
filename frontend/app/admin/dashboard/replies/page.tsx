'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, Check, ChevronDown, ExternalLink, Flame, Loader2, Mail, MessageCircle, Pause, Phone, PhoneCall, RotateCw, Send, Trophy, XCircle } from 'lucide-react';
import { companyFinderApi } from '@/lib/api';
import { apiMessage, errorBox, input, label, panel, plainButton, primaryButton, textarea, when } from '../find-companies/shared';

type Group = 'contact' | 'answer' | 'meeting' | 'waiting' | 'won' | 'lost';

interface Answer {
  id: number; kind: 'answer' | 'nudge'; intent: string; summary: string; to_address: string; subject: string; body: string; whatsapp: string;
  state: 'drafting' | 'ready' | 'sent' | 'skipped' | 'failed'; send_at: string | null; sent_at: string | null;
  their_from: string; their_subject: string; their_text: string; their_at: string | null; error: string;
}
interface Deal {
  id: number; name: string; town: string; country: string; email: string; phone: string; website: string; result: string; deal_nudges: number;
  replied_at: string | null; last_them: string | null; demo_url: string | null; phoneE164: string; waNumber: string; group: Group;
  answer: Answer | null;
  contact_details: { phones?: string[]; emails?: string[]; links?: string[] } | null; contact_shared_at: string | null; contact_done_at: string | null;
  call: { outcome: string; summary: string; contact_name: string; contact_email: string; callback_time: string; ended_at: string | null } | null;
}
interface PlanPrice { setup: number; monthly: number }
interface Plans { starter: PlanPrice; growth: PlanPrice; pro: PlanPrice; terms: string }
interface Settings { autoSend: boolean; replyNow: boolean; delayMin: number; bookingLink: string; whatsapp: string; offer: string; signer: string; nudges: number; nudgeDays: number; plans?: Plans; agentNote?: string }
const PLAN_ROWS: Array<{ key: 'starter' | 'growth' | 'pro'; name: string; what: string }> = [
  { key: 'starter', name: 'Starter', what: '60 call minutes, 1,500 chat replies, 2 people' },
  { key: 'growth', name: 'Growth', what: '300 call minutes, 5,000 chat replies, 5 people, auto calls and campaigns' },
  { key: 'pro', name: 'Pro', what: '1,000 call minutes, 20,000 chat replies, 20 people, we find customers, own set-up and training' },
];

const TABS: Array<{ key: Group; label: string }> = [
  { key: 'contact', label: 'Shared contact' },
  { key: 'answer', label: 'Answer now' },
  { key: 'meeting', label: 'Meetings' },
  { key: 'waiting', label: 'Waiting for them' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
];

const INTENT: Record<string, string> = {
  interested: 'Interested', question: 'Has a question', price: 'Asks the price', meeting: 'Wants a meeting',
  not_interested: 'Said no', unsubscribe: 'Asked for no more emails', auto_reply: 'Automatic reply', other: '',
};

function ago(iso: string | null | undefined): string {
  if (!iso) return '';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function inMin(iso: string | null): string {
  if (!iso) return '';
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  return min <= 0 ? 'in a moment' : min < 60 ? `in ${min} min` : `at ${when(iso)}`;
}

/** Everyone who answered us: the AI answer for each, quick ways to reach them, and the result. */
export default function RepliesPage() {
  const [deals, setDeals] = useState<Deal[]>([]);
  const [counts, setCounts] = useState<Record<Group, number>>({ contact: 0, answer: 0, meeting: 0, waiting: 0, won: 0, lost: 0 });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<Group>('answer');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const picked = useRef(false);

  const load = useCallback(async () => {
    try {
      const d = (await companyFinderApi.deals()).data.data;
      setDeals(d.deals || []);
      setCounts(d.counts);
      setSettings((s) => s || d.settings);
      if (!picked.current) {
        picked.current = true;
        const asked = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
        if (asked && TABS.some((t) => t.key === asked)) setTab(asked as Group);
        else if (d.counts.contact) setTab('contact'); // people who shared their contact come first
        else if (!d.counts.answer) setTab(d.counts.meeting ? 'meeting' : 'waiting');
      }
      setError('');
    } catch (err) {
      setError(apiMessage(err, 'Could not load the replies.'));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const shown = deals.filter((d) => d.group === tab);

  return (
    <div className="max-w-[1000px] mx-auto px-4 py-6 sm:px-6 lg:py-8 text-[#f6f4ee]">
      <h1 className="text-xl sm:text-2xl font-medium">Replies &amp; deals</h1>
      <p className="text-[16px] text-[#b3ae9f] mt-1 mb-5">
        Everyone who answered us, by email or on the phone. The AI writes the answer the moment they reply. Answer fast, reach them the quickest way, and win the deal.
      </p>

      {settings && <SettingsPanel settings={settings} onSaved={setSettings} />}

      <div className="flex flex-wrap gap-2 my-5">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`h-9 px-4 rounded-full text-[16px] border transition-colors inline-flex items-center gap-1.5 ${tab === t.key ? (t.key === 'contact' ? 'bg-amber-500 border-amber-500 text-black' : 'bg-[#3d8547] border-[#3d8547] text-white') : t.key === 'contact' && counts.contact ? 'border-amber-400 text-amber-200 hover:bg-amber-500/10' : 'border-[#4d4a40] text-[#e2ded2] hover:bg-white/[0.06]'}`}>
            {t.key === 'contact' && <Flame className="w-4 h-4" />}{t.label} <span className="opacity-80">({counts[t.key] || 0})</span>
          </button>
        ))}
      </div>

      {error && <div className={`${errorBox} mb-4`}>{error}</div>}
      {!loaded && <p className="flex items-center gap-2 text-[#b3ae9f]"><Loader2 className="w-4 h-4 animate-spin" /> Loading</p>}
      {loaded && shown.length === 0 && (
        <div className={`${panel} p-5 text-[16px] text-[#e2ded2]`}>
          {tab === 'contact' ? 'Nobody shared a phone, email or profile yet. When someone does, they show here first, with a loud alert.' : tab === 'answer' ? 'Nobody is waiting for an answer. When a company writes back, its answer appears here within a minute.' : 'Nothing here yet.'}
        </div>
      )}
      <ul className="space-y-4">
        {shown.map((d) => <DealCard key={d.id} deal={d} settings={settings} onChange={load} />)}
      </ul>
    </div>
  );
}

function SettingsPanel({ settings, onSaved }: { settings: Settings; onSaved: (s: Settings) => void }) {
  const [open, setOpen] = useState(false);
  const [s, setS] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const save = async (patch: Partial<Settings>) => {
    setBusy(true);
    setNote('');
    try {
      const saved = (await companyFinderApi.saveDealSettings(patch)).data.data as Settings;
      setS(saved);
      onSaved(saved);
      setNote(saved.agentNote ? `Saved. ${saved.agentNote}` : 'Saved.');
    } catch (err) {
      setNote(apiMessage(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`${panel} p-4`}>
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-[16px] cursor-pointer">
          <input type="checkbox" className="w-4 h-4 accent-[#3d8547]" checked={s.autoSend} disabled={busy} onChange={(e) => save({ autoSend: e.target.checked })} />
          {s.replyNow ? 'Answers go by themselves at once, any hour' : `Answers go by themselves ${s.delayMin} min after they are written, in their working hours`}
        </label>
        <label className="inline-flex items-center gap-2 text-[16px] cursor-pointer">
          <input type="checkbox" className="w-4 h-4 accent-[#3d8547]" checked={s.replyNow} disabled={busy || !s.autoSend} onChange={(e) => save({ replyNow: e.target.checked })} />
          Answer at once
        </label>
        <span className="text-[16px] text-[#b3ae9f]">
          {!s.autoSend ? 'Every answer waits for you to press Send.' : s.replyNow ? 'Every real email gets its answer within a minute or two, with our WhatsApp number for quick contact. Automatic "we got your email" messages get none.' : 'Every real email gets its answer, with our WhatsApp number. Automatic "we got your email" messages get none. Written at night, it goes at 8 am their time.'}
        </span>
        <button onClick={() => setOpen(!open)} className={`${plainButton} ml-auto`}>
          How answers are written <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {open && (
        <div className="grid sm:grid-cols-2 gap-4 mt-4">
          <div>
            <span className={label}>Wait before an answer goes (minutes)</span>
            <input className={input} type="number" min={0} max={1440} value={s.delayMin} onChange={(e) => setS({ ...s, delayMin: Number(e.target.value) })} />
          </div>
          <div>
            <span className={label}>Signed by</span>
            <input className={input} value={s.signer} onChange={(e) => setS({ ...s, signer: e.target.value })} />
          </div>
          <div>
            <span className={label}>Link to book a call (Calendly or similar)</span>
            <input className={input} placeholder="https://calendly.com/..." value={s.bookingLink} onChange={(e) => setS({ ...s, bookingLink: e.target.value })} />
          </div>
          <div>
            <span className={label}>Our WhatsApp number (with country code)</span>
            <input className={input} placeholder="923011060841" value={s.whatsapp} onChange={(e) => setS({ ...s, whatsapp: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <span className={label}>Extra offer the AI may tell, on top of the plan prices (empty: none)</span>
            <textarea className={`${textarea} w-full`} rows={2} placeholder="For example: first month free for clinics that start this month." value={s.offer} onChange={(e) => setS({ ...s, offer: e.target.value })} />
          </div>
          <div>
            <span className={label}>Nudges when they go quiet (0 = none)</span>
            <input className={input} type="number" min={0} max={10} value={s.nudges} onChange={(e) => setS({ ...s, nudges: Number(e.target.value) })} />
          </div>
          <div>
            <span className={label}>Days of quiet before a nudge</span>
            <input className={input} type="number" min={1} max={30} value={s.nudgeDays} onChange={(e) => setS({ ...s, nudgeDays: Number(e.target.value) })} />
          </div>
          <div className="sm:col-span-2 flex items-center gap-3">
            <button className={primaryButton} disabled={busy} onClick={() => save({ ...s, plans: undefined, agentNote: undefined })}>{busy ? 'Saving' : 'Save'}</button>
            {note && <span className="text-[16px] text-[#8fd18c]">{note}</span>}
          </div>
        </div>
      )}
      {open && s.plans && <PlansBox plans={s.plans} busy={busy} onSave={(plans) => save({ plans })} />}
      {!open && note && <p className="text-[16px] text-[#8fd18c] mt-2">{note}</p>}
    </div>
  );
}

/** The plan prices Sara says on calls and the email and LinkedIn answers write: a set-up paid once, then a monthly fee. */
function PlansBox({ plans, busy, onSave }: { plans: Plans; busy: boolean; onSave: (p: Plans) => void }) {
  const [p, setP] = useState(plans);
  const set = (key: 'starter' | 'growth' | 'pro', field: 'setup' | 'monthly', v: string) => setP({ ...p, [key]: { ...p[key], [field]: Math.max(0, Number(v) || 0) } });
  return (
    <div className="mt-5 border-t border-white/10 pt-4">
      <p className="text-[17px] font-semibold">Plans and prices (US dollars)</p>
      <p className="text-[16px] text-[#b3ae9f] mt-1">
        Sara says these on calls, and the email and LinkedIn answers write them, when someone asks about price, what is included, how it works or what we need from them. Set-up is paid once; the monthly fee covers running and maintenance.
      </p>
      <div className="mt-3 space-y-3">
        {PLAN_ROWS.map((r) => (
          <div key={r.key} className="grid sm:grid-cols-[150px_1fr_1fr] gap-3 items-end">
            <div>
              <p className="text-[16px] font-semibold">{r.name}</p>
              <p className="text-[14px] text-[#b3ae9f]">{r.what}</p>
            </div>
            <div>
              <span className={label}>Set-up, once ($)</span>
              <input className={input} type="number" min={0} value={p[r.key].setup} onChange={(e) => set(r.key, 'setup', e.target.value)} />
            </div>
            <div>
              <span className={label}>Every month ($)</span>
              <input className={input} type="number" min={0} value={p[r.key].monthly} onChange={(e) => set(r.key, 'monthly', e.target.value)} />
            </div>
          </div>
        ))}
        <div>
          <span className={label}>Terms they may tell (contract, cancelling, payment). Empty: they say the team confirms terms in writing.</span>
          <textarea className={`${textarea} w-full`} rows={2} placeholder="For example: paid monthly, no long contract, cancel with 30 days notice." value={p.terms} onChange={(e) => setP({ ...p, terms: e.target.value })} />
        </div>
        <button className={primaryButton} disabled={busy} onClick={() => onSave(p)}>{busy ? 'Saving' : 'Save prices and teach Sara'}</button>
      </div>
    </div>
  );
}

function DealCard({ deal: d, settings, onChange }: { deal: Deal; settings: Settings | null; onChange: () => void }) {
  const a = d.answer;
  const open = !!a && ['drafting', 'ready', 'failed'].includes(a.state);
  const [to, setTo] = useState(a?.to_address || '');
  const [subject, setSubject] = useState(a?.subject || '');
  const [body, setBody] = useState(a?.body || '');
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [full, setFull] = useState(false);

  // a new answer (or a rewrite) replaces what is in the boxes, unless the admin is changing it
  useEffect(() => {
    if (edited) return;
    setTo(a?.to_address || '');
    setSubject(a?.subject || '');
    setBody(a?.body || '');
  }, [a?.id, a?.state, a?.body, a?.subject, a?.to_address]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (name: string, run: () => Promise<unknown>, done = '') => {
    setBusy(name);
    setError('');
    setNote('');
    try {
      await run();
      if (done) setNote(done);
      setEdited(false);
      onChange();
    } catch (err) {
      setError(apiMessage(err, 'That did not work.'));
    } finally {
      setBusy('');
    }
  };

  const theirWords = a?.their_text || '';
  const place = [d.town, d.country].filter(Boolean).join(', ');
  const heard = a?.their_at || d.last_them || d.call?.ended_at || d.replied_at;
  const waText = (a?.whatsapp || `Hi, this is ${settings?.signer || 'Zia'} from Greatodeal. Thanks for your reply. When is a good time for a quick 10-minute call?`);
  const waLink = d.waNumber ? `https://wa.me/${d.waNumber}?text=${encodeURIComponent(waText)}` : '';

  return (
    <li className={`${panel} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[18px] font-medium">{d.name}</h2>
        {place && <span className="text-[16px] text-[#b3ae9f]">{place}</span>}
        {heard && <span className="text-[16px] text-[#e0b84a]">heard from them {ago(heard)}</span>}
        {a?.intent && INTENT[a.intent] && <span className="text-sm px-2 py-0.5 rounded-full border border-[#4d4a40] text-[#e2ded2]">{INTENT[a.intent]}</span>}
      </div>

      {/* They shared a way to reach them */}
      {d.contact_shared_at && !d.contact_done_at && <ContactBox deal={d} onDone={onChange} />}

      {/* What they said */}
      {a?.kind === 'answer' && theirWords && (
        <div className="mt-3 rounded-xl bg-[#201f1a] border border-[#3a372f] p-3">
          <p className="text-sm text-[#b3ae9f] mb-1">They wrote{a.their_from ? ` (${a.their_from})` : ''}{a.summary ? `: ${a.summary}` : ''}</p>
          <p className="text-[16px] whitespace-pre-wrap text-[#f6f4ee]">{full || theirWords.length < 500 ? theirWords : `${theirWords.slice(0, 500)}...`}</p>
          {theirWords.length >= 500 && <button onClick={() => setFull(!full)} className="text-sm text-[#8fd18c] mt-1">{full ? 'Show less' : 'Show all'}</button>}
        </div>
      )}
      {d.call?.summary && (
        <p className="mt-3 text-[16px] text-[#e2ded2]">
          <span className="text-[#b3ae9f]">On the phone{d.call.contact_name ? ` with ${d.call.contact_name}` : ''}:</span> {d.call.summary}
          {d.call.callback_time ? <span className="text-[#e0b84a]"> Call back: {d.call.callback_time}</span> : null}
        </p>
      )}

      {/* The answer */}
      {open && a && (
        <div className="mt-4">
          <p className="text-sm text-[#b3ae9f] mb-2">
            {a.state === 'drafting' ? 'The AI is writing the answer...' : a.kind === 'nudge' ? `Nudge ${d.deal_nudges + 1}: they went quiet, a short reminder is ready` : 'Your answer, written by the AI. Change anything you like.'}
          </p>
          {a.state !== 'drafting' && (
            <div className="space-y-2">
              <input className={`${input} w-full`} value={to} onChange={(e) => { setTo(e.target.value); setEdited(true); }} aria-label="To" />
              <input className={`${input} w-full`} value={subject} onChange={(e) => { setSubject(e.target.value); setEdited(true); }} aria-label="Subject" />
              <textarea className={`${textarea} w-full`} rows={Math.min(14, Math.max(6, body.split('\n').length + 1))} value={body} onChange={(e) => { setBody(e.target.value); setEdited(true); }} aria-label="Message" />
            </div>
          )}
          {a.error && a.state !== 'drafting' && <p className="text-sm text-[#e0b84a] mt-1">{a.error === 'Sending' ? 'Sending...' : a.error}</p>}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button className={primaryButton} disabled={!!busy || a.state === 'drafting'} onClick={() => act('send', () => companyFinderApi.sendAnswer(a.id, { to, subject, body }), 'Sent.')}>
              {busy === 'send' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send now
            </button>
            {a.send_at && !edited && (
              <>
                <span className="text-[16px] text-[#8fd18c]">Goes by itself {inMin(a.send_at)}</span>
                <button className={plainButton} disabled={!!busy} onClick={() => act('hold', () => companyFinderApi.holdAnswer(a.id), 'Held: it waits for you now.')}><Pause className="w-4 h-4" /> Hold</button>
              </>
            )}
            {edited && a.send_at && <span className="text-[16px] text-[#e0b84a]">You changed it: press Send now, or it goes as the AI wrote it {inMin(a.send_at)}.</span>}
            <button className={plainButton} disabled={!!busy || a.state === 'drafting'} onClick={() => act('redraft', () => companyFinderApi.redraftAnswer(a.id), 'Written again.')}><RotateCw className="w-4 h-4" /> Write again</button>
            <button className={plainButton} disabled={!!busy} onClick={() => act('skip', () => companyFinderApi.skipAnswer(a.id), 'Put aside.')}>Do not send</button>
          </div>
        </div>
      )}
      {!open && a?.state === 'sent' && (
        <p className="mt-3 text-[16px] text-[#b3ae9f]">
          {a.kind === 'nudge' ? 'Nudge' : 'Answer'} sent {ago(a.sent_at)} to {a.to_address}.
          {settings && settings.nudges > 0 && d.group === 'waiting' ? ` Nudges sent: ${d.deal_nudges} of ${settings.nudges}.` : ''}
        </p>
      )}

      {/* Fastest ways to reach them */}
      <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-[#3a372f]">
        {waLink && <a className={plainButton} href={waLink} target="_blank" rel="noreferrer"><MessageCircle className="w-4 h-4" /> WhatsApp</a>}
        {d.phoneE164 && <a className={plainButton} href={`tel:${d.phoneE164}`}><Phone className="w-4 h-4" /> Call {d.phoneE164}</a>}
        {d.phoneE164 && (
          <button className={plainButton} disabled={!!busy} onClick={() => act('call', () => companyFinderApi.callNow(d.id), 'The AI agent is calling them now. The call shows on the Calls page.')}>
            {busy === 'call' ? <Loader2 className="w-4 h-4 animate-spin" /> : <PhoneCall className="w-4 h-4" />} AI agent calls now
          </button>
        )}
        <Link className={plainButton} href={`/admin/dashboard/conversation/${d.id}`}><Mail className="w-4 h-4" /> All emails</Link>
        {d.demo_url && <a className={plainButton} href={d.demo_url} target="_blank" rel="noreferrer"><ExternalLink className="w-4 h-4" /> Their demo</a>}
      </div>

      {/* Result */}
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <span className="text-[16px] text-[#b3ae9f] mr-1">Result:</span>
        <button className={`${plainButton} ${d.result === 'meeting' ? 'bg-white/[0.08]' : ''}`} disabled={!!busy} onClick={() => act('meeting', () => companyFinderApi.setResult(String(d.id), 'meeting'), 'Marked: meeting booked.')}><CalendarCheck className="w-4 h-4" /> Meeting booked</button>
        <button className={`${plainButton} ${d.result === 'won' ? 'bg-[#3d8547] border-[#3d8547]' : ''}`} disabled={!!busy} onClick={() => act('won', () => companyFinderApi.setResult(String(d.id), 'won'), 'Deal won.')}><Trophy className="w-4 h-4" /> Won</button>
        <button className={plainButton} disabled={!!busy} onClick={() => act('lost', () => companyFinderApi.setResult(String(d.id), 'not_interested'), 'Marked: not interested.')}><XCircle className="w-4 h-4" /> Not interested</button>
        {(d.result === 'won' || d.result === 'not_interested' || d.result === 'meeting') && (
          <button className={plainButton} disabled={!!busy} onClick={() => act('open', () => companyFinderApi.setResult(String(d.id), 'replied'), 'Open again.')}>Open again</button>
        )}
      </div>

      {error && <div className={`${errorBox} mt-3`}>{error}</div>}
      {note && <p className="text-[16px] text-[#8fd18c] mt-2">{note}</p>}
    </li>
  );
}

function ContactBox({ deal: d, onDone }: { deal: Deal; onDone: () => void }) {
  const c = d.contact_details || {};
  const [busy, setBusy] = useState(false);
  const done = async () => {
    setBusy(true);
    try {
      await companyFinderApi.contactDone('company', String(d.id));
      onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 rounded-xl border-2 border-amber-400/60 bg-amber-500/[0.08] p-3">
      <p className="text-[16px] text-amber-200 font-medium flex items-center gap-2 mb-2"><Flame className="w-4 h-4 text-amber-400" /> They shared their contact {ago(d.contact_shared_at)}. Reach them now.</p>
      <div className="flex flex-wrap gap-2">
        {(c.phones || []).map((p) => (
          <span key={p} className="inline-flex gap-2">
            <a className={primaryButton} href={`tel:${p.replace(/[^\d+]/g, '')}`}><Phone className="w-4 h-4" /> {p}</a>
            <a className={plainButton} href={`https://wa.me/${p.replace(/\D/g, '').replace(/^00/, '')}`} target="_blank" rel="noreferrer"><MessageCircle className="w-4 h-4" /> WhatsApp</a>
          </span>
        ))}
        {(c.emails || []).map((e) => <a key={e} className={plainButton} href={`mailto:${e}`}><Mail className="w-4 h-4" /> {e}</a>)}
        {(c.links || []).map((l) => <a key={l} className={plainButton} href={l} target="_blank" rel="noreferrer"><ExternalLink className="w-4 h-4" /> {l.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}</a>)}
        <button className={`${plainButton} ml-auto`} disabled={busy} onClick={done}><Check className="w-4 h-4" /> I contacted them</button>
      </div>
    </div>
  );
}
