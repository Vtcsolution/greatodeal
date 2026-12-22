'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ExternalLink, Link2, Loader2, Pause, Play, RotateCw, Save, Send, X } from 'lucide-react';
import { linkedinDmApi } from '@/lib/api';
import { apiMessage, errorBox, input, label, noteBox, panel, plainButton, primaryButton, textarea, when } from '../find-companies/shared';

type Group = 'going' | 'needs' | 'talking' | 'demo' | 'won' | 'lost';

interface Settings {
  dsn: string; hasKey: boolean; accountId: string; accountName: string; isOn: boolean; delayMin: number; delayMax: number;
  hoursFrom: number; hoursTo: number; timeZone: string; dailyCap: number; onlyOurs: boolean; lastPollAt: string | null; lastOkAt: string | null; lastError: string;
}
interface Chat {
  chat_id: string; name: string; headline: string; company: string; location: string; profile_url: string; website: string; email: string; phone: string;
  stage: 'talking' | 'demo' | 'meeting' | 'won' | 'lost'; paused: boolean; summary: string; demo_page: string; demo_note: string; last_at: string | null; we_started: boolean;
  reply_id: number | null; reply_text: string | null; reply_state: 'waiting' | 'held' | 'sent' | 'skipped' | 'failed' | null; reply_why: string | null;
  send_at: string | null; sent_at: string | null; reply_error: string | null; intent: string | null;
  messages: Array<{ from_us: boolean; text: string; at: string }>;
}

const TABS: Array<{ key: Group; label: string }> = [
  { key: 'needs', label: 'Needs you' },
  { key: 'going', label: 'Reply going out' },
  { key: 'talking', label: 'Talking' },
  { key: 'demo', label: 'Demo / meeting' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
];

const groupOf = (c: Chat): Group => {
  if (c.stage === 'won') return 'won';
  if (c.stage === 'lost') return 'lost';
  if (c.reply_state === 'held' || c.reply_state === 'failed') return 'needs';
  if (c.reply_state === 'waiting') return 'going';
  if (c.stage === 'demo' || c.stage === 'meeting') return 'demo';
  return 'talking';
};

function inMin(iso: string | null): string {
  if (!iso) return '';
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  return min <= 0 ? 'in a moment' : min < 60 ? `in ${min} min` : `at ${when(iso)}`;
}
function ago(iso: string | null): string {
  if (!iso) return 'never';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** LinkedIn DMs: every answer to our DMs, the AI reply going out within the hour, and the chat so far. */
export default function LinkedInDmsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [sentToday, setSentToday] = useState(0);
  const [tab, setTab] = useState<Group>('needs');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [setup, setSetup] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = (await linkedinDmApi.state()).data.data;
      setSettings(d.settings);
      setChats(d.chats || []);
      setSentToday(d.sentToday || 0);
      setError('');
    } catch (err) {
      setError(apiMessage(err, 'Could not load LinkedIn DMs.'));
    }
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, [load]);

  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, chats.filter((c) => groupOf(c) === t.key).length])) as Record<Group, number>, [chats]);
  useEffect(() => {
    if (chats.length && !counts[tab]) {
      const first = TABS.find((t) => counts[t.key]);
      if (first) setTab(first.key);
    }
  }, [chats, counts, tab]);

  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setNote('');
    try {
      await fn();
      if (done) setNote(done);
      await load();
    } catch (err) {
      setError(apiMessage(err, 'That did not work. Try again.'));
    } finally {
      setBusy('');
    }
  };

  const connected = !!settings?.accountId && !!settings?.hasKey;
  const shown = chats.filter((c) => groupOf(c) === tab);

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-16">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[#f6f4ee]">LinkedIn DMs</h1>
          <p className="text-sm text-[#b3ae9f]">You send the first DM. When they answer, the AI reads their profile and the chat and replies as you, within the hour, at a random time like a person. Demos are made when they ask.</p>
        </div>
        <div className="flex gap-2">
          {connected && (
            <button className={settings?.isOn ? plainButton : primaryButton} disabled={!!busy}
              onClick={() => act('switch', () => linkedinDmApi.saveSettings({ isOn: !settings?.isOn }), settings?.isOn ? 'Switched off. Nothing is read or sent.' : 'Switched on. Answers go out by themselves.')}>
              {settings?.isOn ? <><Pause className="w-4 h-4" /> Switch off</> : <><Play className="w-4 h-4" /> Switch on</>}
            </button>
          )}
          {connected && (
            <button className={plainButton} disabled={!!busy} onClick={() => act('check', async () => {
              const f = (await linkedinDmApi.check()).data.data.found;
              setNote(f ? `${f} new ${f === 1 ? 'answer' : 'answers'}. The replies are written.` : 'No new answers.');
            })}>
              {busy === 'check' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />} Check now
            </button>
          )}
        </div>
      </div>

      {error && <div className={errorBox}><X className="w-4 h-4 mt-0.5 shrink-0" /><p className="flex-1">{error}</p><button onClick={() => setError('')} aria-label="Close"><X className="w-4 h-4" /></button></div>}
      {note && <div className={noteBox}>{note}</div>}

      {settings && (
        <div className={`${panel} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center gap-3">
            <span className={`w-2.5 h-2.5 rounded-full ${!connected || settings.lastError ? 'bg-[#e0705f]' : settings.isOn ? 'bg-[#6fbf73]' : 'bg-[#c9a13b]'}`} />
            <p className="flex-1 text-[15px] text-[#e2ded2]">
              {!connected
                ? 'LinkedIn is not connected yet.'
                : settings.lastError
                  ? settings.lastError
                  : settings.isOn
                    ? <>On. Reading <b>{settings.accountName || 'your LinkedIn'}</b> every 5 minutes (last {ago(settings.lastOkAt)}). Replies wait {settings.delayMin} to {settings.delayMax} minutes. {sentToday} sent in the last 24 hours (limit {settings.dailyCap}).</>
                    : <>Connected to <b>{settings.accountName || 'your LinkedIn'}</b>, switched off.</>}
            </p>
            <button className={plainButton} onClick={() => setSetup(!setup)}>{setup ? 'Close' : connected ? 'Settings' : 'Connect LinkedIn'}</button>
          </div>
          {setup && <Setup settings={settings} onSaved={load} onError={setError} onNote={setNote} />}
        </div>
      )}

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
          <p className="font-semibold text-[#e2ded2]">{chats.length ? 'Nobody in this group.' : 'No answers yet.'}</p>
          {!chats.length && <p>When someone answers one of your DMs, the chat shows here with the reply the AI wrote.</p>}
        </div>
      ) : (
        <div className="space-y-3">{shown.map((c) => <ChatCard key={c.chat_id} c={c} busy={busy} act={act} />)}</div>
      )}
    </div>
  );
}

function Setup({ settings, onSaved, onError, onNote }: { settings: Settings; onSaved: () => void; onError: (m: string) => void; onNote: (m: string) => void }) {
  const [f, setF] = useState({ dsn: settings.dsn, key: '', delayMin: settings.delayMin, delayMax: settings.delayMax, hoursFrom: settings.hoursFrom, hoursTo: settings.hoursTo, timeZone: settings.timeZone, dailyCap: settings.dailyCap, onlyOurs: settings.onlyOurs });
  const [busy, setBusy] = useState('');
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try { await fn(); await onSaved(); } catch (e) { onError(apiMessage(e, 'That did not work.')); } finally { setBusy(''); }
  };
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });

  return (
    <div className="space-y-4 border-t border-[#3a372f] pt-3">
      <div>
        <p className="font-semibold text-[#e2ded2]">1. The LinkedIn connection (Unipile account)</p>
        <div className="grid sm:grid-cols-2 gap-3 mt-2">
          <div><label className={label}>Address (DSN)</label><input className={input} value={f.dsn} onChange={(e) => setF({ ...f, dsn: e.target.value })} placeholder="api8.unipile.com:13851" /></div>
          <div><label className={label}>Access key</label><input className={input} type="password" value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} placeholder={settings.hasKey ? 'Saved. Type to change it' : ''} autoComplete="new-password" /></div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={primaryButton} disabled={!!busy} onClick={() => run('save1', () => linkedinDmApi.saveSettings({ dsn: f.dsn, ...(f.key ? { key: f.key } : {}) }))}>
          {busy === 'save1' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save
        </button>
        <button className={plainButton} disabled={!!busy || !settings.hasKey} onClick={() => run('connect', async () => {
          const url = (await linkedinDmApi.connect()).data.data.url;
          window.open(url, '_blank', 'noopener');
          onNote('Sign in to LinkedIn on the page that opened. Then press "Find my account".');
        })}>
          <Link2 className="w-4 h-4" /> 2. Connect LinkedIn
        </button>
        <button className={plainButton} disabled={!!busy || !settings.hasKey} onClick={() => run('find', async () => {
          const a = (await linkedinDmApi.findAccount()).data.data;
          onNote(`Connected: ${a.name}. Check the settings below, then press Switch on.`);
        })}>
          {busy === 'find' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} 3. Find my account
        </button>
      </div>
      <div>
        <p className="font-semibold text-[#e2ded2]">How it replies</p>
        <div className="grid sm:grid-cols-3 gap-3 mt-2">
          <div><label className={label}>Wait at least (minutes)</label><input className={input} type="number" value={f.delayMin} onChange={num('delayMin')} /></div>
          <div><label className={label}>Wait at most (minutes)</label><input className={input} type="number" value={f.delayMax} onChange={num('delayMax')} /></div>
          <div><label className={label}>Most replies in 24 hours</label><input className={input} type="number" value={f.dailyCap} onChange={num('dailyCap')} /></div>
          <div><label className={label}>Reply from (hour)</label><input className={input} type="number" value={f.hoursFrom} onChange={num('hoursFrom')} /></div>
          <div><label className={label}>Reply until (hour, 24 = midnight)</label><input className={input} type="number" value={f.hoursTo} onChange={num('hoursTo')} /></div>
          <div><label className={label}>Your time zone</label><input className={input} value={f.timeZone} onChange={(e) => setF({ ...f, timeZone: e.target.value })} /></div>
        </div>
        <label className="flex items-center gap-2 mt-3 text-[15px] text-[#e2ded2]">
          <input type="checkbox" checked={f.onlyOurs} onChange={(e) => setF({ ...f, onlyOurs: e.target.checked })} /> Only answer chats where you sent the first DM
        </label>
        <p className="text-sm text-[#b3ae9f] mt-2">0 to 24 means any time of day. A wait of 10 to 55 minutes looks like a person who answers within the hour. Your reply settings (WhatsApp, offer, signer) come from Replies & Deals.</p>
        <button className={`${primaryButton} mt-2`} disabled={!!busy} onClick={() => run('save2', () => linkedinDmApi.saveSettings({ delayMin: f.delayMin, delayMax: f.delayMax, hoursFrom: f.hoursFrom, hoursTo: f.hoursTo, timeZone: f.timeZone, dailyCap: f.dailyCap, onlyOurs: f.onlyOurs }))}>
          {busy === 'save2' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save
        </button>
      </div>
    </div>
  );
}

function ChatCard({ c, busy, act }: { c: Chat; busy: string; act: (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const [text, setText] = useState(c.reply_text || '');
  useEffect(() => { setText(c.reply_text || ''); }, [c.reply_text]);
  const open = c.reply_state === 'waiting' || c.reply_state === 'held' || c.reply_state === 'failed';
  const id = c.reply_id as number;
  const k = (x: string) => `${x}${c.chat_id}`;

  return (
    <div className={`${panel} p-4 space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[17px] font-semibold text-[#f6f4ee]">{c.name || 'LinkedIn member'}{c.paused && <span className="ml-2 text-xs text-[#c9a13b]">paused</span>}</p>
          <p className="text-sm text-[#b3ae9f]">{[c.headline, c.location].filter(Boolean).join(' · ')}</p>
          {c.summary && <p className="text-sm text-[#e2ded2] mt-1">{c.summary}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {c.profile_url && <a className={plainButton} href={c.profile_url} target="_blank" rel="noreferrer"><ExternalLink className="w-4 h-4" /> Profile</a>}
          {c.demo_page && <a className={plainButton} href={c.demo_page} target="_blank" rel="noreferrer"><ExternalLink className="w-4 h-4" /> Their demo</a>}
        </div>
      </div>

      <div className="space-y-1.5 max-h-72 overflow-auto pr-1">
        {c.messages.map((m, i) => (
          <div key={i} className={`flex ${m.from_us ? 'justify-end' : 'justify-start'}`}>
            <p className={`max-w-[80%] px-3 py-2 rounded-2xl text-[15px] whitespace-pre-wrap ${m.from_us ? 'bg-[#3d8547]/25 text-[#e2ded2]' : 'bg-white/[0.06] text-[#f6f4ee]'}`}>
              {m.text}<span className="block text-[11px] opacity-60 mt-0.5">{when(m.at)}</span>
            </p>
          </div>
        ))}
      </div>

      {open && (
        <div className="space-y-2 border-t border-[#3a372f] pt-3">
          <p className="text-[15px] text-[#e2ded2]">
            {c.reply_state === 'waiting' && <>The AI reply goes by itself <b>{inMin(c.send_at)}</b>.</>}
            {c.reply_state === 'held' && <span className="text-[#c9a13b]">Waiting for you: {c.reply_why}</span>}
            {c.reply_state === 'failed' && <span className="text-[#e0705f]">Not sent: {c.reply_error}</span>}
          </p>
          <textarea className={`${textarea} min-h-[90px]`} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex flex-wrap gap-1.5">
            <button className={primaryButton} disabled={!!busy || !text.trim()} onClick={() => act(k('send'), async () => {
              if (text !== c.reply_text) await linkedinDmApi.edit(id, text);
              await linkedinDmApi.sendNow(id);
            }, 'Sent on LinkedIn.')}>
              {busy === k('send') ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send now
            </button>
            {text !== c.reply_text && <button className={plainButton} disabled={!!busy} onClick={() => act(k('edit'), () => linkedinDmApi.edit(id, text), 'Saved.')}><Save className="w-4 h-4" /> Save text</button>}
            {c.reply_state === 'waiting' && <button className={plainButton} disabled={!!busy} onClick={() => act(k('hold'), () => linkedinDmApi.hold(id))}><Pause className="w-4 h-4" /> Hold</button>}
            <button className={plainButton} disabled={!!busy} onClick={() => act(k('redraft'), () => linkedinDmApi.redraft(id))}>
              {busy === k('redraft') ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />} Write again
            </button>
            <button className={plainButton} disabled={!!busy} onClick={() => act(k('skip'), () => linkedinDmApi.skip(id))}><X className="w-4 h-4" /> Don&apos;t send</button>
          </div>
        </div>
      )}
      {c.reply_state === 'sent' && <p className="text-sm text-[#b3ae9f]">Last AI reply sent {when(c.sent_at)}.</p>}
      {c.demo_note && <p className="text-sm text-[#b3ae9f]">{c.demo_note}</p>}

      <div className="flex flex-wrap gap-1.5">
        <button className={plainButton} disabled={!!busy} onClick={() => act(k('pause'), () => linkedinDmApi.setChat(c.chat_id, { paused: !c.paused }))}>
          {c.paused ? <><Play className="w-4 h-4" /> Let the AI answer</> : <><Pause className="w-4 h-4" /> I will answer this one</>}
        </button>
        {(['won', 'lost'] as const).map((s) => (
          <button key={s} className={c.stage === s ? primaryButton : plainButton} disabled={!!busy}
            onClick={() => act(k(s), () => linkedinDmApi.setChat(c.chat_id, { stage: c.stage === s ? 'talking' : s }))}>
            {s === 'won' ? 'Won' : 'Lost'}
          </button>
        ))}
      </div>
    </div>
  );
}
