'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Loader2 } from 'lucide-react';
import { callAgentApi } from '@/lib/api';
import { OUTCOME_LABELS } from './CallCard';
import type { CallRow } from './CallCard';
import { apiMessage, chip, clock, errorBox, input, label, panel, plainButton, primaryButton } from '../find-companies/shared';

interface State {
  demosWaiting: number;
  crmUrl: string;
  crmHasKey: boolean;
  crmReady: boolean;
  hasKey: boolean;
  hasNumber: boolean;
  fromNumber: string;
  line: 'auto' | 'telnyx' | 'retell';
  telnyx: { hasKey: boolean; number: string; ready: boolean; voice: string; balance?: { balance: number; available: number; currency: string } | null };
  lines?: { retell: { minutes: number; calls: number }; telnyx: { minutes: number; calls: number } };
  publicPhone?: string;
  setUp: boolean;
  on: boolean;
  resumeAt?: string;
  warmOnly: boolean;
  countries: string;
  callDays: number[];
  callHours: string;
  tries: number;
  agentName: string;
  hookUrl: string;
  answers: boolean;
  shown: boolean;
  waiting: number;
  nextCallAt: string | null;
  calling: number;
  calledToday: number;
  calledTotal: number;
  talked: number;
  interested: number;
  callbacks: number;
  minutes: number;
  hot: number;
  warm: number;
  cold: number;
  incoming: number;
  outcomes: Array<{ outcome: string; n: number }>;
  days: Array<{ day: string; calls: number; interested: number }>;
  canCallNow: number;
}

interface Callable {
  companyId: string;
  name: string;
  town: string;
  country: string;
  phone: string;
  warm: boolean;
  kind: string;
  missing: string;
  blocked: string;
  cannotCall: boolean;
  localTime: string;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <div className={`${panel} p-4 flex gap-3`}>
      <span className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold ${done ? 'bg-[#3d8547] text-white' : 'border border-[#4d4a40] text-[#f6f4ee]'}`}>
        {done ? <Check className="w-4 h-4" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[18px] font-semibold text-[#f6f4ee]">{title}</p>
        {children}
      </div>
    </div>
  );
}

/** Call agent: set it up once, choose who and when it calls, turn it on, and watch the numbers. */
export default function CallAgentPage() {
  const [s, setS] = useState<State | null>(null);
  const [line, setLine] = useState<CallRow[]>([]);
  const [companies, setCompanies] = useState<Callable[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [key, setKey] = useState('');
  const [number, setNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [testAs, setTestAs] = useState('');
  const [tKey, setTKey] = useState('');
  const [tNumber, setTNumber] = useState('');
  const [testLine, setTestLine] = useState<'' | 'telnyx' | 'retell'>('');
  const [countries, setCountries] = useState('');
  const [name, setName] = useState('');
  const [hours, setHours] = useState('');
  const [typed, setTyped] = useState(false);

  const apply = useCallback((next: State, fresh: boolean) => {
    setS(next);
    if (fresh) {
      setCountries(next.countries);
      setName(next.agentName);
      setHours(next.callHours);
    }
  }, []);

  const load = useCallback(async (fresh: boolean) => {
    try {
      const [state, waiting] = await Promise.all([callAgentApi.state(), callAgentApi.list({ show: 'line' })]);
      apply(state.data.data, fresh);
      setLine(waiting.data.data.items);
      setLoadError('');
    } catch (err) {
      setLoadError(apiMessage(err, 'Could not load the call agent.') + ' Trying again by itself.');
    }
  }, [apply]);

  const loadCompanies = useCallback(async (text: string) => {
    try {
      setCompanies((await callAgentApi.companies(text)).data.data);
    } catch {
      setCompanies([]);
    }
  }, []);

  useEffect(() => {
    load(true);
    loadCompanies('');
  }, [load, loadCompanies]);
  useEffect(() => {
    const timer = setInterval(() => load(!typed), 30000);
    return () => clearInterval(timer);
  }, [load, typed]);

  const run = async (what: string, work: () => Promise<string>, fresh = true) => {
    setBusy(what);
    setError('');
    setNote('');
    try {
      setNote(await work());
      setTyped(false);
      await load(fresh);
      await loadCompanies(q);
    } catch (err) {
      setError(apiMessage(err, 'That did not work.'));
    } finally {
      setBusy('');
    }
  };
  const spin = (what: string) => busy === what && <Loader2 className="w-3.5 h-3.5 animate-spin" />;

  if (!s) {
    return (
      <div className="max-w-[1550px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 text-[#f6f4ee]">
        {error ? <div className={errorBox}>{error}</div> : <p className="flex items-center gap-2 text-[#b3ae9f]"><Loader2 className="w-4 h-4 animate-spin" /> Loading</p>}
      </div>
    );
  }

  const dayWords = s.callDays.map(d => DAY_NAMES[d]).join(', ');
  const most = Math.max(1, ...s.days.map(d => d.calls));
  const totalOutcomes = Math.max(1, s.outcomes.reduce((sum, o) => sum + o.n, 0));
  const toggleDay = (d: number) => {
    const next = s.callDays.includes(d) ? s.callDays.filter(x => x !== d) : [...s.callDays, d];
    if (next.length === 0) return;
    run('days', async () => { await callAgentApi.saveOptions({ days: next }); return 'Days saved. The waiting calls moved to the new days.'; });
  };
  const tile = (title: string, value: number) => (
    <div className={`${panel} p-4`}>
      <p className="text-[13px] font-semibold tracking-wide text-[#8c8779] uppercase">{title}</p>
      <p className="text-2xl font-semibold text-[#f6f4ee] mt-1">{value}</p>
    </div>
  );

  return (
    <div className="max-w-[1550px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 text-[#f6f4ee]">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-medium">AI call agent</h1>
          <p className="text-sm text-[#b3ae9f]">{s.agentName} phones the companies you emailed, in their own daytime, tells them what is missing on their own website, what Greatodeal would add for their kind of business, and asks if they want a free demo. It also answers when somebody calls your number.</p>
        </div>
        <Link href="/admin/dashboard/calls" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#8fd18c] hover:underline">
          See all calls <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
      {s.demosWaiting > 0 && (
        <Link href="/admin/dashboard/demos" className="block mb-4 rounded-xl border border-[#e0b84a] bg-[#141410] p-3 text-[16px] text-[#e0b84a] hover:underline">
          {s.demosWaiting} {s.demosWaiting === 1 ? 'demo is' : 'demos are'} made and waiting for your OK. Open Demos, read the email and approve it.
        </Link>
      )}

      {loadError && <div className={`${errorBox} mb-4`}>{loadError}</div>}
      {error && <div className={`${errorBox} mb-4`}>{error}</div>}
      {note && <div className="mb-4 px-3.5 py-3 bg-[#3d8547]/10 border border-[#3d8547]/40 rounded-xl text-[16px] text-[#8fd18c]">{note}</div>}

      <div className={`rounded-[20px] border p-4 sm:p-5 mb-4 ${s.on ? 'border-[#3d8547] bg-[#22301f]/40' : 'border-[#3a372f] bg-[#201f1a]/60'}`}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-medium">Calling by itself: {s.on ? 'on' : 'off'}{!s.on && s.resumeAt ? `, starts again ${new Date(s.resumeAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}</h2>
            <p className="text-[16px] text-[#e2ded2] mt-0.5">
              {s.agentName} phones each company in its own time: {dayWords}, {s.callHours}. {s.countries ? `Only in: ${s.countries}.` : 'Every country.'}
            </p>
          </div>
          <button
            onClick={() => {
              const turnOn = !s.on;
              if (turnOn && !window.confirm(`Turn calling on? ${s.agentName} will phone the companies in the line by itself, at their own best time. Each call uses your balance on the voice platform.`)) return;
              run('switch', async () => { await callAgentApi.setSwitch(turnOn); return turnOn ? 'Calling is on.' : 'Calling is off. The calls it put in the line were taken out.'; });
            }}
            disabled={!!busy || (!s.setUp && !s.on)} className={s.on ? plainButton : primaryButton}
          >
            {spin('switch')} {s.on ? 'Turn off' : 'Turn on'}
          </button>
          {!s.on && s.setUp && (
            <label className="text-[15px] text-[#b3ae9f] flex flex-col gap-1">
              Start again by itself on
              <input
                type="date" className="bg-[#1a1915] border border-[#3a372f] rounded-lg px-2 py-1 text-[#f6f4ee]" disabled={!!busy}
                value={s.resumeAt ? s.resumeAt.slice(0, 10) : ''}
                onChange={(e) => {
                  const day = e.target.value;
                  run('switch', async () => {
                    await callAgentApi.setSwitch(false, day ? new Date(`${day}T09:00:00`).toISOString() : '');
                    return day ? `Calling starts again by itself on ${day}, 9:00 your time.` : 'No start date: calling stays off.';
                  });
                }}
              />
            </label>
          )}
        </div>
        <p className="text-[16px] text-[#e2ded2] mt-3">
          <span className="font-semibold text-[#f6f4ee]">{s.waiting}</span> waiting for their best time{s.nextCallAt ? ` (next ${clock(s.nextCallAt)} your time)` : ''} ·{' '}
          <span className="font-semibold text-[#f6f4ee]">{s.calling}</span> on a call now · <span className="font-semibold text-[#f6f4ee]">{s.calledToday}</span> called today ·{' '}
          <span className="font-semibold text-[#f6f4ee]">{s.canCallNow}</span> more can join the line
          {!s.setUp && <span className="text-[#e0b84a]"> · Do the three set-up steps below first.</span>}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {tile('Calls made', s.calledTotal)}
        {tile('Talked to a person', s.talked)}
        {tile('Want the details', s.interested)}
        {tile('Minutes used', s.minutes)}
      </div>

      {s.lines && (
        <div className={`${panel} p-4 mb-4 grid sm:grid-cols-3 gap-3`}>
          <div>
            <p className="text-sm text-[#b3ae9f]">First line (Retell)</p>
            <p className="text-[16px] text-[#f6f4ee]">{s.lines.retell.calls} calls · {s.lines.retell.minutes} min</p>
          </div>
          <div>
            <p className="text-sm text-[#b3ae9f]">Cheaper line (Telnyx)</p>
            <p className="text-[16px] text-[#f6f4ee]">{s.lines.telnyx.calls} calls · {s.lines.telnyx.minutes} min</p>
          </div>
          <div>
            <p className="text-sm text-[#b3ae9f]">Telnyx balance</p>
            <p className="text-[16px] text-[#f6f4ee]">
              {s.telnyx?.balance ? `$${s.telnyx.balance.available.toFixed(2)} left` : s.telnyx?.hasKey ? 'Could not read it right now' : 'Add the Telnyx key first'}
              {s.telnyx?.balance ? <span className="text-sm text-[#b3ae9f]"> · about {Math.floor(s.telnyx.balance.available / 0.07)} min of calls</span> : null}
            </p>
          </div>
        </div>
      )}

      <div className={`${panel} p-4 mb-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <p className="text-[18px] font-semibold">Leads from the calls</p>
          <p className="text-sm text-[#b3ae9f]">After each call the agent gives a score from 0 to 100%. Hot: 70 and up. Warm: 40 to 69. Cold: under 40.</p>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {([['hot', 'Hot', '#e0705f', s.hot], ['warm', 'Warm', '#e0b84a', s.warm], ['cold', 'Cold', '#7aa7d9', s.cold]] as const).map(([id, word, color, n]) => (
            <Link key={id} href="/admin/dashboard/calls" className="rounded-xl border border-[#3a372f] bg-[#141410] p-3 hover:border-[#4d4a40]">
              <p className="text-[15px] font-semibold" style={{ color }}>{word}</p>
              <p className="text-2xl font-semibold text-[#f6f4ee]">{n}</p>
            </Link>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-3 mb-6">
        <div className={`${panel} p-4`}>
          <p className="text-[18px] font-semibold mb-3">Calls each day, last 14 days</p>
          <div className="flex items-end gap-1.5 h-32">
            {s.days.map(d => (
              <div key={d.day} className="flex-1 h-full flex items-end" title={`${d.day}: ${d.calls} ${d.calls === 1 ? 'call' : 'calls'}, ${d.interested} want the details`}>
                <div className="w-full rounded-t bg-[#3d8547]" style={{ height: d.calls ? `${Math.max(6, (d.calls / most) * 100)}%` : '2px', opacity: d.calls ? 1 : 0.35 }} />
              </div>
            ))}
          </div>
          <div className="flex justify-between text-sm text-[#8c8779] mt-1.5"><span>{s.days[0]?.day.slice(5)}</span><span>Today</span></div>
        </div>
        <div className={`${panel} p-4`}>
          <p className="text-[18px] font-semibold mb-3">How the calls went</p>
          {s.outcomes.length === 0 && <p className="text-[16px] text-[#b3ae9f]">No finished calls yet.</p>}
          <ul className="space-y-2">
            {s.outcomes.map(o => (
              <li key={o.outcome} className="text-[16px]">
                <div className="flex justify-between"><span>{(OUTCOME_LABELS[o.outcome] || OUTCOME_LABELS.unknown).label}</span><span className="text-[#b3ae9f]">{o.n}</span></div>
                <div className="h-1.5 rounded-full bg-[#3a372f] mt-1"><div className="h-1.5 rounded-full" style={{ width: `${(o.n / totalOutcomes) * 100}%`, background: (OUTCOME_LABELS[o.outcome] || OUTCOME_LABELS.unknown).color }} /></div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <h2 className="text-xl font-medium mb-1">Set up</h2>
      <p className="text-sm text-[#b3ae9f] mb-3">Four steps, once.</p>
      <div className="space-y-3 mb-6">
        <Step n={1} done={s.hasKey && s.hasNumber} title="Add the voice key and number">
          <p className="text-[16px] text-[#e2ded2] mt-0.5">
            {s.hasKey && s.hasNumber ? `Done. Calls go out from ${s.fromNumber}.` : 'From your voice platform account: the secret key (API Keys, the one with the webhook badge) and the phone number you bought there.'}
          </p>
          <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end mt-3">
            <div>
              <label className={label}>Secret key {s.hasKey && <span className="text-[#8fd18c] text-sm">(saved)</span>}</label>
              <input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={s.hasKey ? 'Type a new key to replace it' : 'Paste the secret key'} className={input} />
            </div>
            <div>
              <label className={label}>Number it calls from</label>
              <input value={number} onChange={e => setNumber(e.target.value)} placeholder={s.fromNumber || '+19386669504'} className={input} />
            </div>
            <button onClick={() => run('keys', async () => { await callAgentApi.saveKeys({ key: key.trim() || undefined, number: number.trim() || undefined }); setKey(''); setNumber(''); return 'Saved.'; })}
              disabled={!!busy || (!key.trim() && !number.trim())} className={`${primaryButton} !h-10 !px-4`}>{spin('keys')} Save</button>
          </div>
          <p className="text-[16px] font-medium mt-5">Cheaper line (Telnyx) {s.telnyx?.ready && <span className="text-[#8fd18c] text-sm">(ready)</span>}</p>
          <p className="text-sm text-[#b3ae9f] mt-0.5">About half the price a minute. From your Telnyx account: the API key (Keys and credentials) and the number you bought there. Then press Set up the agent.</p>
          <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end mt-3">
            <div>
              <label className={label}>Telnyx API key {s.telnyx?.hasKey && <span className="text-[#8fd18c] text-sm">(saved)</span>}</label>
              <input type="password" autoComplete="off" value={tKey} onChange={e => setTKey(e.target.value)} placeholder={s.telnyx?.hasKey ? 'Type a new key to replace it' : 'Paste the Telnyx API key'} className={input} />
            </div>
            <div>
              <label className={label}>Telnyx number</label>
              <input value={tNumber} onChange={e => setTNumber(e.target.value)} placeholder={s.telnyx?.number || '+15550001111'} className={input} />
            </div>
            <button onClick={() => run('tkeys', async () => { await callAgentApi.saveKeys({ telnyxKey: tKey.trim() || undefined, telnyxNumber: tNumber.trim() || undefined }); setTKey(''); setTNumber(''); return 'Saved. Now press Set up the agent.'; })}
              disabled={!!busy || (!tKey.trim() && !tNumber.trim())} className={`${primaryButton} !h-10 !px-4`}>{spin('tkeys')} Save</button>
          </div>
          <label className={`${label} mt-4`}>Which line makes the calls</label>
          <select value={s.line || 'auto'} onChange={e => { const line = e.target.value as 'auto' | 'telnyx' | 'retell'; run('line', async () => { await callAgentApi.saveKeys({ line }); return 'Saved.'; }); }}
            disabled={!!busy} className={`${input} max-w-[560px]`}>
            <option value="auto">First line first; Telnyx by itself when its balance runs out (recommended)</option>
            <option value="telnyx">Telnyx only (cheapest)</option>
            <option value="retell">First line only</option>
          </select>
        </Step>
        <Step n={2} done={s.setUp} title="Set up the agent">
          <p className="text-[16px] text-[#e2ded2] mt-0.5">This makes the agent on the voice platform with its words, and the agent that answers your number. Press it again after you change its name.</p>
          <button onClick={() => run('setup', async () => { await callAgentApi.setup(); return 'The agent is ready.'; })} disabled={!!busy || ((!s.hasKey || !s.hasNumber) && !(s.telnyx?.hasKey && s.telnyx?.number))} className={`${s.setUp ? plainButton : primaryButton} mt-3`}>
            {spin('setup')} {s.setUp ? 'Set up again' : 'Set up the agent'}
          </button>
        </Step>
        <Step n={3} done={false} title="Hear it on your own phone">
          <p className="text-[16px] text-[#e2ded2] mt-0.5">The agent calls your phone and talks to you as if you were the company you pick, with that company's real details (its kind of business, what its website is missing).</p>
          <div className="flex flex-wrap gap-3 mt-3">
            <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+447700900123" className={`${input} max-w-[240px]`} />
            <select value={testAs} onChange={e => setTestAs(e.target.value)} className={`${input} max-w-[360px]`}>
              <option value="">Call me as: any business (Sara asks what you do)</option>
              <option value="sample:dental">Call me as: a sample dental practice</option>
              <option value="sample:call_center">Call me as: a sample call center</option>
              {companies.map(c => <option key={c.companyId} value={c.companyId}>Call me as: {c.name} ({c.kind})</option>)}
            </select>
            <select value={testLine} onChange={e => setTestLine(e.target.value as '' | 'telnyx' | 'retell')} className={`${input} max-w-[240px]`}>
              <option value="">Line: as chosen above</option>
              <option value="telnyx">Line: Telnyx</option>
              <option value="retell">Line: first line</option>
            </select>
            <button onClick={() => run('test', async () => { await callAgentApi.test(phone.trim(), testAs || undefined, testLine || undefined); return 'Your phone will ring in a few seconds. The call shows on the Calls page afterwards.'; })} disabled={!!busy || !s.setUp || phone.trim().length < 8} className={`${plainButton} !h-10 !px-4`}>
              {spin('test')} Call me
            </button>
          </div>
        </Step>
        <Step n={4} done={s.crmReady} title="Demos for companies that say yes">
          <p className="text-[16px] text-[#e2ded2] mt-0.5">
            {s.crmReady
              ? 'Ready. A company that says yes on the phone gets its own demo, made by itself and trained with its details and website. See them, read the email and approve it on the Demos page.'
              : 'The demo maker is not answering yet. Open the Demos page to see what is missing.'}
          </p>
          <Link href="/admin/dashboard/demos" className={`${plainButton} mt-3`}>Open Demos</Link>
        </Step>
      </div>

      <h2 className="text-xl font-medium mb-3">Who it calls, and when</h2>
      <div className={`${panel} p-4 sm:p-5 mb-6 space-y-5`}>
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" checked={s.warmOnly} disabled={!!busy} onChange={e => run('warm', async () => { await callAgentApi.saveOptions({ warmOnly: e.target.checked }); return 'Saved.'; })} className="mt-1.5 w-4 h-4 accent-[#3d8547]" />
          <span>
            <span className="block text-[16px] font-semibold">Only companies that opened or clicked our email</span>
            <span className="block text-sm text-[#b3ae9f]">Off: every emailed company with a phone number is called.</span>
          </span>
        </label>
        <div className="grid sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_0.6fr_auto] gap-3 items-end">
          <div>
            <label className={label}>Countries to call</label>
            <input value={countries} onChange={e => { setCountries(e.target.value); setTyped(true); }} placeholder="All countries" className={input} />
          </div>
          <div>
            <label className={label}>The agent's name</label>
            <input value={name} onChange={e => { setName(e.target.value); setTyped(true); }} className={input} />
          </div>
          <div>
            <label className={label}>Tries per company</label>
            <select value={s.tries} disabled={!!busy} onChange={e => run('tries', async () => { await callAgentApi.saveOptions({ tries: Number(e.target.value) }); return 'Saved.'; })} className={input}>
              {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <button onClick={() => run('who', async () => { await callAgentApi.saveOptions({ countries, agentName: name }); return name.trim() !== s.agentName ? 'Saved. Press "Set up again" so the agent uses its new name.' : 'Saved.'; })} disabled={!!busy} className={`${primaryButton} !h-10 !px-4`}>
            {spin('who')} Save
          </button>
        </div>
        <p className="text-sm text-[#b3ae9f] -mt-2">Leave Countries empty to call every country. Or write two-letter codes with commas, like GB, US, AE. Your number must be able to call them.</p>
        <div>
          <label className={label}>Days it calls (in the company's own time)</label>
          <div className="flex flex-wrap gap-2">
            {DAY_NAMES.map((d, i) => <button key={d} onClick={() => toggleDay(i)} disabled={!!busy} className={chip(s.callDays.includes(i))}>{d}</button>)}
          </div>
        </div>
        <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end max-w-[560px]">
          <div>
            <label className={label}>Hours it calls (in the company's own time)</label>
            <input value={hours} onChange={e => { setHours(e.target.value); setTyped(true); }} placeholder="10:00-11:30, 14:00-16:00" className={input} />
          </div>
          <button onClick={() => run('hours', async () => { await callAgentApi.saveOptions({ hours }); return 'Hours saved. The waiting calls moved to the new hours.'; })} disabled={!!busy} className={`${plainButton} !h-10 !px-4`}>{spin('hours')} Save hours</button>
        </div>
      </div>

      <h2 className="text-xl font-medium mb-3">When people call you</h2>
      <div className={`${panel} p-4 sm:p-5 mb-6`}>
        <p className="text-[16px] text-[#e2ded2]">
          {s.answers ? `${s.agentName} answers ${s.publicPhone || s.fromNumber}, explains what Greatodeal does, and takes a message for you. ` : 'Press "Set up the agent" first. Then the agent answers your number. '}
          <span className="font-semibold text-[#f6f4ee]">{s.incoming}</span> {s.incoming === 1 ? 'call' : 'calls'} so far. <Link href="/admin/dashboard/calls" className="text-[#8fd18c] hover:underline">See them on the Calls page.</Link>
        </p>
        <label className="flex items-start gap-3 cursor-pointer mt-3">
          <input type="checkbox" checked={s.shown} disabled={!!busy || !s.answers} onChange={e => run('shown', async () => { await callAgentApi.saveOptions({ shown: e.target.checked }); return 'Saved.'; })} className="mt-1.5 w-4 h-4 accent-[#3d8547]" />
          <span>
            <span className="block text-[16px] font-semibold">Show "Call us" with this number on the Contact page</span>
            <span className="block text-sm text-[#b3ae9f]">{s.shown ? `On: the Contact page shows ${s.publicPhone || s.fromNumber}.` : 'Off: the number is not shown on the website.'}</span>
          </span>
        </label>
      </div>

      <h2 className="text-xl font-medium mb-3">Waiting to be called ({s.waiting})</h2>
      <div className={`${panel} mb-6 overflow-x-auto`}>
        {line.length === 0 ? <p className="p-4 text-[16px] text-[#b3ae9f]">Nobody is waiting. Turn calling on, or pick a company below.</p> : (
          <table className="w-full text-[16px]">
            <thead><tr className="text-left text-[13px] font-semibold tracking-wide text-[#8c8779] uppercase"><th className="px-4 py-2">Company</th><th className="px-4 py-2">Phone</th><th className="px-4 py-2">Its time</th><th className="px-4 py-2">Your time</th><th /></tr></thead>
            <tbody>
              {line.map(c => (
                <tr key={c.id} className="border-t border-[#3a372f]">
                  <td className="px-4 py-2"><span className="font-semibold">{c.name}</span><span className="block text-sm text-[#b3ae9f]">{[c.town, c.country].filter(Boolean).join(', ')}</span></td>
                  <td className="px-4 py-2 whitespace-nowrap">{c.phone}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{c.localTime}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-[#b3ae9f]">{clock(c.callAfter)}</td>
                  <td className="px-4 py-2 text-right"><button onClick={() => run(`out-${c.id}`, async () => { await callAgentApi.cancel(c.id); return 'Taken out of the line.'; })} disabled={!!busy} className={plainButton}>Take out</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <h2 className="text-xl font-medium mb-3">Call one company</h2>
      <div className={`${panel} overflow-x-auto`}>
        <div className="p-4 flex gap-3">
          <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') loadCompanies(q); }} placeholder="Search by name, website or town" className={`${input} max-w-[360px]`} />
          <button onClick={() => loadCompanies(q)} className={`${plainButton} !h-10 !px-4`}>Search</button>
        </div>
        {companies.length === 0 ? <p className="px-4 pb-4 text-[16px] text-[#b3ae9f]">No emailed company with a phone number yet. Companies show here after their first email is sent.</p> : (
          <table className="w-full text-[16px]">
            <thead><tr className="text-left text-[13px] font-semibold tracking-wide text-[#8c8779] uppercase"><th className="px-4 py-2">Company</th><th className="px-4 py-2">Phone</th><th className="px-4 py-2">Missing on its website</th><th className="px-4 py-2">Best time (its own)</th><th className="px-4 py-2">Note</th><th /></tr></thead>
            <tbody>
              {companies.map(c => (
                <tr key={c.companyId} className="border-t border-[#3a372f]">
                  <td className="px-4 py-2"><span className="font-semibold">{c.name}</span><span className="block text-sm text-[#b3ae9f]">{[c.kind, c.town, c.country].filter(Boolean).join(' · ')}</span></td>
                  <td className="px-4 py-2 whitespace-nowrap">{c.phone}</td>
                  <td className="px-4 py-2 text-[#e0b84a]">{c.missing}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{c.localTime}</td>
                  <td className="px-4 py-2 text-[#b3ae9f]">{c.blocked || (c.warm ? 'Opened our email' : '')}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    <button onClick={() => run(`best-${c.companyId}`, async () => { await callAgentApi.call(c.companyId, 'best'); return `${c.name} is in the line for its best time.`; })} disabled={!!busy || c.cannotCall || !s.setUp} className={`${plainButton} mr-2`}>At best time</button>
                    <button onClick={() => { if (window.confirm(`Call ${c.name} now?`)) run(`now-${c.companyId}`, async () => { await callAgentApi.call(c.companyId, 'now'); return `Calling ${c.name} now.`; }); }} disabled={!!busy || c.cannotCall || !s.setUp} className={plainButton}>Call now</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
