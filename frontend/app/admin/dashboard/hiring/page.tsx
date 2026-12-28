'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Download, FileText, Loader2, Mail, MessageCircle, Phone, Plus, RotateCw, Save, X } from 'lucide-react';
import { hiringApi } from '@/lib/api';
import { apiMessage, errorBox, input, label, noteBox, panel, plainButton, primaryButton, textarea, when } from '../find-companies/shared';

type Verdict = 'top' | 'good' | 'maybe' | 'no' | '';
type Status = 'new' | 'shortlisted' | 'interview' | 'rejected' | 'hired';
type Tab = 'top' | 'good' | 'maybe' | 'no' | 'picked' | 'waiting' | 'all';

interface Job { id: number; title: string; description: string; open: boolean; since: string; applicants: number; top: number; shortlisted: number; waiting: number }
interface Settings { addresses: string[]; mailbox: string; source: 'page' | 'server' | 'none'; typedUser: string; lastCheckAt: string | null; lastOkAt: string | null; lastError: string }
interface MustHave { need: string; met: 'yes' | 'no' | 'unclear'; evidence: string }
interface Applicant {
  id: number; email: string; from_name: string; subject: string; body: string; cv_chars: number; unread_files: string; received_at: string;
  ai_state: 'waiting' | 'done' | 'failed'; ai_error: string; score: number | null; verdict: Verdict; name: string; phone: string; city: string;
  years: number | null; job_now: string; summary: string; status: Status; notes: string;
  review: { strengths?: string[]; gaps?: string[]; links?: string[]; questions?: string[]; redFlags?: string[]; mustHaves?: MustHave[] };
  files: Array<{ id: number; name: string; mime: string; size: number }>;
}

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'top', label: 'Top' },
  { key: 'good', label: 'Good' },
  { key: 'maybe', label: 'Maybe' },
  { key: 'no', label: 'Not a fit' },
  { key: 'picked', label: 'Shortlisted' },
  { key: 'waiting', label: 'Being read' },
  { key: 'all', label: 'All' },
];

const STATUS: Array<{ key: Status; label: string }> = [
  { key: 'shortlisted', label: 'Shortlist' },
  { key: 'interview', label: 'Interview' },
  { key: 'hired', label: 'Hired' },
  { key: 'rejected', label: 'Not this time' },
];

const SCORE_COLOR: Record<string, string> = {
  top: 'bg-[#3d8547] text-white', good: 'bg-[#2f6f8f] text-white', maybe: 'bg-[#c9a13b] text-[#1a1914]', no: 'bg-[#4d4a40] text-[#e2ded2]', '': 'bg-[#4d4a40] text-[#e2ded2]',
};
const VERDICT_WORD: Record<string, string> = { top: 'Top', good: 'Good', maybe: 'Maybe', no: 'Not a fit', '': '' };
const MET: Record<string, string> = { yes: 'text-[#6fbf73]', no: 'text-[#e0705f]', unclear: 'text-[#c9a13b]' };

function ago(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

const inTab = (a: Applicant, tab: Tab) => {
  if (tab === 'all') return true;
  if (tab === 'waiting') return a.ai_state !== 'done';
  if (tab === 'picked') return a.status === 'shortlisted' || a.status === 'interview' || a.status === 'hired';
  return a.ai_state === 'done' && a.verdict === tab;
};

const waNumber = (phone: string) => {
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = `92${d.slice(1)}`; // a local Pakistani number
  return d.length >= 10 ? d : '';
};

/** Hiring: the CVs sent to career@ and hr@, read and ranked by the AI against the job. */
export default function HiringPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobId, setJobId] = useState<number | null>(null);
  const [people, setPeople] = useState<Applicant[]>([]);
  const [tab, setTab] = useState<Tab>('top');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [checking, setChecking] = useState(false);
  const [editing, setEditing] = useState<'job' | 'new' | 'mailbox' | null>(null);

  const loadPeople = useCallback(async (id: number) => {
    try {
      setPeople((await hiringApi.applicants(id)).data.data || []);
    } catch (err) {
      setError(apiMessage(err, 'Could not load the applicants.'));
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const d = (await hiringApi.overview()).data.data;
      setSettings(d.settings);
      setJobs(d.jobs || []);
      setJobId((cur) => cur ?? d.jobs?.[0]?.id ?? null);
      setError('');
    } catch (err) {
      setError(apiMessage(err, 'Could not load Hiring.'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (jobId) loadPeople(jobId); }, [jobId, loadPeople]);
  useEffect(() => {
    // new CVs and new rankings show without reloading
    const t = setInterval(() => { load(); if (jobId) loadPeople(jobId); }, 30_000);
    return () => clearInterval(t);
  }, [jobId, load, loadPeople]);

  const job = jobs.find((j) => j.id === jobId) || null;
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, people.filter((a) => inTab(a, t.key)).length])) as Record<Tab, number>, [people]);
  useEffect(() => {
    // open on the first tab that has someone in it
    if (people.length && !counts[tab]) {
      const first = TABS.find((t) => counts[t.key]);
      if (first) setTab(first.key);
    }
  }, [people, counts, tab]);

  const check = async () => {
    setChecking(true);
    setNote('');
    try {
      const r = (await hiringApi.check()).data.data;
      setNote(r.error ? '' : r.found ? `${r.found} new ${r.found === 1 ? 'email' : 'emails'} from applicants. The AI is reading them now.` : 'No new applicant emails.');
      if (r.error) setError(r.error);
      await load();
      if (jobId) await loadPeople(jobId);
    } catch (err) {
      setError(apiMessage(err, 'Could not read the mailbox.'));
    } finally {
      setChecking(false);
    }
  };

  const shown = people.filter((a) => inTab(a, tab));

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-16">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#f6f4ee]">Hiring</h1>
          <p className="text-sm text-[#b3ae9f]">CVs emailed to {settings?.addresses.join(' or ') || 'career@greatodeal.com'} are read here by themselves. The AI reads every email and file and ranks each person against the job.</p>
        </div>
        <button className={primaryButton} onClick={check} disabled={checking}>
          {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />} Check for new CVs
        </button>
      </div>

      {error && <div className={errorBox}><X className="w-4 h-4 mt-0.5 shrink-0" /><p className="flex-1">{error}</p><button onClick={() => setError('')} aria-label="Close"><X className="w-4 h-4" /></button></div>}
      {note && <div className={noteBox}>{note}</div>}

      {settings && <MailboxBox settings={settings} open={editing === 'mailbox'} onOpen={(o) => setEditing(o ? 'mailbox' : null)} onSaved={async () => { setEditing(null); await load(); await check(); }} />}

      <div className="flex flex-wrap items-center gap-2">
        {jobs.map((j) => (
          <button key={j.id} onClick={() => { setJobId(j.id); setEditing(null); }}
            className={`text-left px-3.5 py-2 rounded-2xl border transition-colors ${j.id === jobId ? 'border-[#3d8547] bg-[#3d8547]/10' : 'border-[#3a372f] hover:bg-white/[0.04]'}`}>
            <span className="block text-[15px] font-medium text-[#f6f4ee]">{j.title}{!j.open && <span className="ml-2 text-xs text-[#b3ae9f]">(closed)</span>}</span>
            <span className="block text-xs text-[#b3ae9f]">{j.applicants} applied · {j.top} top · {j.shortlisted} shortlisted{j.waiting ? ` · ${j.waiting} being read` : ''}</span>
          </button>
        ))}
        <button className={plainButton} onClick={() => setEditing(editing === 'new' ? null : 'new')}><Plus className="w-4 h-4" /> New job</button>
        {job && <button className={plainButton} onClick={() => setEditing(editing === 'job' ? null : 'job')}><FileText className="w-4 h-4" /> The job</button>}
      </div>

      {editing === 'new' && <JobForm onDone={async (id) => { setEditing(null); await load(); if (id) setJobId(id); }} />}
      {editing === 'job' && job && <JobForm job={job} onDone={async () => { setEditing(null); await load(); await loadPeople(job.id); }} />}

      {job && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {TABS.map((t) => (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={`h-8 px-3 rounded-full text-[15px] border ${tab === t.key ? 'bg-[#f6f4ee] text-[#1a1914] border-[#f6f4ee]' : 'border-[#4d4a40] text-[#e2ded2] hover:bg-white/[0.06]'}`}>
                {t.label} <span className="opacity-70">{counts[t.key] || 0}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <div className={`${panel} p-6 text-[#b3ae9f]`}>
              <p className="font-semibold text-[#e2ded2]">{people.length ? 'Nobody in this group.' : 'No applicants yet.'}</p>
              {!people.length && <p>When someone emails their CV to {settings?.addresses[0] || 'career@greatodeal.com'}, it shows here within about 5 minutes, ranked.</p>}
            </div>
          ) : (
            <div className="space-y-3">
              {shown.map((a, i) => <Card key={a.id} a={a} rank={tab === 'all' || tab === 'picked' ? 0 : i + 1} onChange={() => loadPeople(job.id)} onError={setError} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function MailboxBox({ settings, open, onOpen, onSaved }: { settings: Settings; open: boolean; onOpen: (o: boolean) => void; onSaved: () => void }) {
  const [user, setUser] = useState(settings.typedUser || 'zia@greatodeal.com');
  const [pass, setPass] = useState('');
  const [addresses, setAddresses] = useState(settings.addresses.join(', '));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const bad = settings.source === 'none' || !!settings.lastError;

  const save = async (forget = false) => {
    setBusy(true);
    setErr('');
    try {
      await hiringApi.saveSettings(forget ? { forgetLogin: true } : { addresses, mailboxUser: user, ...(pass ? { mailboxPass: pass } : {}) });
      setPass('');
      onSaved();
    } catch (e) {
      setErr(apiMessage(e, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${panel} p-4 space-y-3`}>
      <div className="flex flex-wrap items-center gap-3">
        <Mail className={`w-5 h-5 ${bad ? 'text-[#e0705f]' : 'text-[#6fbf73]'}`} />
        <p className="flex-1 text-[15px] text-[#e2ded2]">
          {settings.source === 'none'
            ? 'No mailbox is connected yet. Type the login of the mailbox career@ goes to.'
            : settings.lastError
              ? settings.lastError
              : <>Reading <b>{settings.mailbox}</b> for {settings.addresses.join(', ')}. Checked {ago(settings.lastOkAt)}; it checks by itself every 5 minutes.</>}
        </p>
        <button className={plainButton} onClick={() => onOpen(!open)}>{open ? 'Close' : settings.source === 'none' || settings.lastError ? 'Connect the mailbox' : 'Change'}</button>
      </div>
      {open && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className={label}>Mailbox (where career@ goes)</label>
            <input className={input} value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" />
          </div>
          <div>
            <label className={label}>Its password</label>
            <input className={input} type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder={settings.source === 'page' ? 'Saved. Type to change it' : ''} autoComplete="new-password" />
          </div>
          <div className="sm:col-span-2">
            <label className={label}>CVs come to these addresses</label>
            <input className={input} value={addresses} onChange={(e) => setAddresses(e.target.value)} />
          </div>
          <p className="sm:col-span-2 text-sm text-[#b3ae9f]">The password is saved encrypted and only used to read emails sent to these addresses. Emails stay unread in your mailbox.</p>
          {err && <p className="sm:col-span-2 text-sm text-[#e0705f]">{err}</p>}
          <div className="sm:col-span-2 flex gap-2">
            <button className={primaryButton} onClick={() => save()} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save and check</button>
            {settings.source === 'page' && <button className={plainButton} onClick={() => save(true)} disabled={busy}>Forget the login</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function JobForm({ job, onDone }: { job?: Job; onDone: (id?: number) => void }) {
  const [title, setTitle] = useState(job?.title || '');
  const [description, setDescription] = useState(job?.description || '');
  const [since, setSince] = useState((job?.since || new Date().toISOString()).slice(0, 10));
  const [open, setOpen] = useState(job ? job.open : true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      if (job) {
        await hiringApi.saveJob(job.id, { title, description, since, open });
        onDone(job.id);
      } else {
        onDone((await hiringApi.addJob({ title, description, since })).data.data.id);
      }
    } catch (e) {
      setErr(apiMessage(e, 'Could not save the job.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${panel} p-4 space-y-3`}>
      <div>
        <label className={label}>Job title</label>
        <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="SEO Specialist" />
      </div>
      <div>
        <label className={label}>The job, as you posted it (the AI ranks everyone against this)</label>
        <textarea className={`${textarea} min-h-[180px]`} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className={label}>Read emails from</label>
          <input className={input} type="date" value={since} onChange={(e) => setSince(e.target.value)} />
        </div>
        {job && (
          <label className="flex items-center gap-2 text-[15px] text-[#e2ded2] h-10">
            <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Open (still taking CVs)
          </label>
        )}
      </div>
      {job && <p className="text-sm text-[#b3ae9f]">Changing the title or the text ranks everyone again against the new words.</p>}
      {err && <p className="text-sm text-[#e0705f]">{err}</p>}
      <div className="flex gap-2">
        <button className={primaryButton} onClick={save} disabled={busy || !title.trim()}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save</button>
        <button className={plainButton} onClick={() => onDone()}>Cancel</button>
      </div>
    </div>
  );
}

function Card({ a, rank, onChange, onError }: { a: Applicant; rank: number; onChange: () => void; onError: (m: string) => void }) {
  const [more, setMore] = useState(false);
  const [notes, setNotes] = useState(a.notes);
  const [busy, setBusy] = useState('');
  const r = a.review || {};
  const wa = waNumber(a.phone);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      onChange();
    } catch (e) {
      onError(apiMessage(e, 'That did not work. Try again.'));
    } finally {
      setBusy('');
    }
  };

  const download = (f: Applicant['files'][number]) => act(`f${f.id}`, async () => {
    const blob = (await hiringApi.file(f.id)).data as Blob;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = f.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  return (
    <div className={`${panel} p-4 space-y-3`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className={`w-14 h-14 rounded-2xl flex flex-col items-center justify-center shrink-0 ${SCORE_COLOR[a.ai_state === 'done' ? a.verdict : '']}`}>
          {a.ai_state === 'done' ? <><span className="text-xl font-bold leading-none">{a.score}</span><span className="text-[10px] opacity-80">of 100</span></> : <Loader2 className="w-5 h-5 animate-spin" />}
        </div>
        <div className="flex-1 min-w-[220px]">
          <p className="text-[17px] font-semibold text-[#f6f4ee]">
            {rank ? <span className="text-[#b3ae9f] mr-1.5">#{rank}</span> : null}
            {a.name || a.from_name || a.email}
            {a.ai_state === 'done' && <span className="ml-2 text-sm font-normal text-[#b3ae9f]">{VERDICT_WORD[a.verdict]}</span>}
            {a.status !== 'new' && <span className="ml-2 px-2 py-0.5 rounded-full text-xs bg-white/[0.08] text-[#e2ded2]">{STATUS.find((s) => s.key === a.status)?.label.replace('Shortlist', 'Shortlisted') || a.status}</span>}
          </p>
          <p className="text-sm text-[#b3ae9f]">
            {[a.job_now, a.years !== null ? `${a.years} ${a.years === 1 ? 'year' : 'years'}` : '', a.city].filter(Boolean).join(' · ')}
            {(a.job_now || a.years !== null || a.city) ? ' · ' : ''}applied {when(a.received_at)}
          </p>
          {a.ai_state === 'done' && <p className="mt-1.5 text-[15px] text-[#e2ded2]">{a.summary}</p>}
          {a.ai_state === 'waiting' && <p className="mt-1.5 text-[15px] text-[#b3ae9f]">The AI is reading the email and CV.{a.ai_error ? ` Last try: ${a.ai_error}` : ''}</p>}
          {a.ai_state === 'failed' && <p className="mt-1.5 text-[15px] text-[#e0705f]">The AI could not rank this one: {a.ai_error} Press Rank again.</p>}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <a className={plainButton} href={`mailto:${a.email}`}><Mail className="w-4 h-4" /> {a.email}</a>
        {a.phone && <a className={plainButton} href={`tel:${a.phone.replace(/[^\d+]/g, '')}`}><Phone className="w-4 h-4" /> {a.phone}</a>}
        {wa && <a className={plainButton} href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer"><MessageCircle className="w-4 h-4" /> WhatsApp</a>}
        {a.files.map((f) => (
          <button key={f.id} className={plainButton} onClick={() => download(f)} disabled={busy === `f${f.id}`}>
            {busy === `f${f.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} {f.name}
          </button>
        ))}
      </div>

      {a.ai_state === 'done' && !!r.mustHaves?.length && (
        <ul className="space-y-1">
          {r.mustHaves.map((m, i) => (
            <li key={i} className="text-[15px] text-[#e2ded2] flex gap-2">
              <span className={`shrink-0 font-semibold ${MET[m.met]}`}>{m.met === 'yes' ? 'Has it' : m.met === 'no' ? 'Missing' : 'Not clear'}</span>
              <span>{m.need}{m.evidence ? <span className="text-[#b3ae9f]"> : {m.evidence}</span> : null}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {STATUS.map((s) => (
          <button key={s.key} className={a.status === s.key ? primaryButton : plainButton} disabled={!!busy}
            onClick={() => act(s.key, () => hiringApi.update(a.id, { status: a.status === s.key ? 'new' : s.key }))}>
            {busy === s.key ? <Loader2 className="w-4 h-4 animate-spin" /> : a.status === s.key ? <Check className="w-4 h-4" /> : null} {s.label}
          </button>
        ))}
        <button className={plainButton} disabled={!!busy} onClick={() => act('rank', () => hiringApi.rankAgain(a.id))}>
          {busy === 'rank' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />} Rank again
        </button>
        <button className={plainButton} onClick={() => setMore(!more)}>
          <ChevronDown className={`w-4 h-4 transition-transform ${more ? 'rotate-180' : ''}`} /> {more ? 'Less' : 'More'}
        </button>
      </div>

      {more && (
        <div className="space-y-3 border-t border-[#3a372f] pt-3 text-[15px]">
          {!!r.strengths?.length && <List title="What they bring" items={r.strengths} />}
          {!!r.gaps?.length && <List title="What is missing" items={r.gaps} />}
          {!!r.redFlags?.length && <List title="Watch out" items={r.redFlags} />}
          {!!r.questions?.length && <List title="Ask in the interview" items={r.questions} />}
          {!!r.links?.length && (
            <div>
              <p className="font-semibold text-[#e2ded2]">Links</p>
              <ul className="list-disc ml-5">
                {r.links.map((l, i) => {
                  const href = /^https?:\/\//i.test(l) ? l : /^[\w.-]+\.[a-z]{2,}/i.test(l) ? `https://${l}` : '';
                  return <li key={i}>{href ? <a className="text-[#7fb7d9] underline break-all" href={href} target="_blank" rel="noreferrer nofollow">{l}</a> : <span className="text-[#b3ae9f]">{l}</span>}</li>;
                })}
              </ul>
            </div>
          )}
          {a.unread_files && <p className="text-[#c9a13b]">Files the AI could not read as text (open them yourself): {a.unread_files}</p>}
          {!a.cv_chars && !a.files.length && <p className="text-[#c9a13b]">No CV was attached. Ranked from the email only.</p>}
          <div>
            <p className="font-semibold text-[#e2ded2]">Their email: {a.subject}</p>
            <p className="whitespace-pre-wrap text-[#b3ae9f] max-h-72 overflow-auto">{a.body}</p>
          </div>
          <div>
            <label className={label}>Your notes</label>
            <textarea className={`${textarea} min-h-[70px]`} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <button className={`${plainButton} mt-2`} disabled={notes === a.notes || !!busy} onClick={() => act('notes', () => hiringApi.update(a.id, { notes }))}>
              {busy === 'notes' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save notes
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="font-semibold text-[#e2ded2]">{title}</p>
      <ul className="list-disc ml-5 text-[#b3ae9f]">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
}
