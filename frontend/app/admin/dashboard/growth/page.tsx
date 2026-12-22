'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Lightbulb, Loader2, RotateCw, Save, Target } from 'lucide-react';
import { closingApi, growthApi } from '@/lib/api';
import { KIT, NICHES, OFFER, PLAN } from '@/lib/marketingKit';
import { apiMessage, chip, errorBox, input, panel, plainButton, primaryButton, textarea } from '../find-companies/shared';
import Autopilot from './Autopilot';
import Deals from './Deals';
import type { Closing } from './types';

type Step = 'messages' | 'replies' | 'demos' | 'meetings' | 'pilots' | 'clients';
type TargetKey = Step | 'liRequests' | 'videos';
type ManualKey = 'liRequests' | 'videos' | 'meetings' | 'pilots' | 'clients';

interface Week {
  start: string;
  current: boolean;
  auto: { emails: number; liSent: number; replies: number; demos: number; calls: number; meetings: number; pilots: number; clients: number; liRequests: number };
  manual: Record<ManualKey, number> & { note: string };
  funnel: Record<Step, number>;
}
interface Overview {
  weeks: Week[];
  targets: Record<TargetKey, number>;
  checks: string[];
  startedOn: string | null;
  tip: { step: string; text: string };
  pipeline: { talking: number; meeting: number; won: number; demosWaiting: number };
}

const STEPS: Array<{ key: Step; label: string; how: string }> = [
  { key: 'messages', label: 'Messages sent', how: 'Emails + LinkedIn messages, counted by themselves' },
  { key: 'replies', label: 'Replies', how: 'Email replies + LinkedIn chats that answered' },
  { key: 'demos', label: 'Demos sent', how: 'Demo emails that went out' },
  { key: 'meetings', label: 'Calls and meetings', how: 'AI calls where someone talked + meetings asked for' },
  { key: 'pilots', label: 'Pilots started', how: 'Free pilots started' },
  { key: 'clients', label: 'Paid clients', how: 'Deals won by a payment' },
];
const MANUAL: Array<{ key: ManualKey; label: string }> = [
  { key: 'videos', label: 'Videos posted' },
  { key: 'liRequests', label: 'LinkedIn requests by hand' },
  { key: 'meetings', label: 'Other meetings' },
  { key: 'pilots', label: 'Other pilots' },
  { key: 'clients', label: 'Other paid clients' },
];
const TARGETS: Array<{ key: TargetKey; label: string }> = [
  ...STEPS.map(({ key, label }) => ({ key, label })),
  { key: 'liRequests', label: 'LinkedIn requests' },
  { key: 'videos', label: 'Videos' },
];

const weekLabel = (start: string) => {
  const d = new Date(`${start}T00:00:00Z`);
  const end = new Date(d.getTime() + 6 * 86400000);
  const f = (x: Date) => x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${f(d)} – ${f(end)}`;
};

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={plainButton}
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }).catch(() => undefined);
      }}
    >
      {done ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

/** Growth plan: this week's sales numbers against the targets, the marketing kit, and the 30-day plan. */
export default function GrowthPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [tab, setTab] = useState<'numbers' | 'auto' | 'deals' | 'kit' | 'plan'>('numbers');
  const [closing, setClosing] = useState<Closing | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [weekStart, setWeekStart] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [targets, setTargets] = useState<Record<string, string> | null>(null);
  const [saved, setSaved] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await growthApi.overview();
      setData(r.data.data);
      setError('');
    } catch (e) {
      setError(apiMessage(e, 'Could not load the growth numbers.'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if ((tab === 'auto' || tab === 'deals') && !closing) {
      closingApi.overview().then((r) => setClosing(r.data.data)).catch((e) => setError(apiMessage(e, 'Could not load the deals.')));
    }
  }, [tab, closing]);

  // the typing boxes follow the week picked
  const week = data?.weeks.find((w) => w.start === weekStart) || data?.weeks[0];
  useEffect(() => {
    if (!week) return;
    setTyped({ ...Object.fromEntries(MANUAL.map(({ key }) => [key, String(week.manual[key])])), note: week.manual.note });
  }, [week?.start, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const flash = (text: string) => { setSaved(text); setTimeout(() => setSaved(''), 2000); };

  const saveWeek = async () => {
    if (!week) return;
    setBusy(true);
    try {
      const body: Record<string, number | string> = { note: typed.note || '' };
      for (const { key } of MANUAL) body[key] = Math.max(0, Math.round(Number(typed[key]) || 0));
      const r = await growthApi.saveWeek(week.start, body);
      setData(r.data.data);
      flash('Saved');
    } catch (e) {
      setError(apiMessage(e, 'Could not save the week.'));
    } finally {
      setBusy(false);
    }
  };

  const saveTargets = async () => {
    if (!targets) return;
    setBusy(true);
    try {
      const body: Record<string, number> = {};
      for (const { key } of TARGETS) body[key] = Math.max(0, Math.round(Number(targets[key]) || 0));
      const r = await growthApi.saveTargets(body);
      setData(r.data.data);
      setTargets(null);
      flash('Targets saved');
    } catch (e) {
      setError(apiMessage(e, 'Could not save the targets.'));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (id: string) => {
    if (!data) return;
    const next = data.checks.includes(id) ? data.checks.filter((c) => c !== id) : [...data.checks, id];
    setData({ ...data, checks: next });
    try {
      await growthApi.saveChecks(next);
      if (!data.startedOn) load();
    } catch (e) {
      setError(apiMessage(e, 'Could not save the plan.'));
      load();
    }
  };

  if (!data) {
    return (
      <div className="p-6 sm:p-8">
        {error ? <div className={errorBox}>{error}</div> : <Loader2 className="w-6 h-6 animate-spin text-[#8c8779]" />}
      </div>
    );
  }

  const cur = data.weeks[0];
  const prev = data.weeks[1];
  const planDone = PLAN.reduce((n, w) => n + w.steps.filter((s) => data.checks.includes(s.id)).length, 0);
  const planAll = PLAN.reduce((n, w) => n + w.steps.length, 0);
  const day = data.startedOn ? Math.floor((Date.now() - new Date(`${data.startedOn}T00:00:00+05:00`).getTime()) / 86400000) + 1 : 0;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl text-[#f6f4ee]">
      <h1 className="text-xl sm:text-2xl font-bold mb-1">Growth plan</h1>
      <p className="text-[#a8a395] text-[16px] mb-5">Your weekly sales numbers, the messages to send, and the 30-day plan. Weeks run Monday to Sunday, Pakistan time.</p>

      <div className="flex flex-wrap gap-2 mb-5">
        <button className={chip(tab === 'numbers')} onClick={() => setTab('numbers')}>This week</button>
        <button className={chip(tab === 'auto')} onClick={() => setTab('auto')}>Autopilot</button>
        <button className={chip(tab === 'deals')} onClick={() => setTab('deals')}>Deals</button>
        <button className={chip(tab === 'kit')} onClick={() => setTab('kit')}>Marketing kit</button>
        <button className={chip(tab === 'plan')} onClick={() => setTab('plan')}>30-day plan ({planDone}/{planAll})</button>
      </div>

      {error && <div className={`${errorBox} mb-4`}>{error}</div>}
      {saved && <div className="mb-4 text-[16px] text-[#6fbf73]">{saved}</div>}

      {tab === 'numbers' && (
        <div className="space-y-5">
          <div className={`${panel} p-4 flex gap-3 items-start`}>
            <Lightbulb className="w-5 h-5 text-[#c9a13b] shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold mb-0.5">What to fix now</div>
              <div className="text-[16px] text-[#e2ded2]">{data.tip.text}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            {STEPS.map(({ key, label, how }) => {
              const value = cur.funnel[key];
              const target = data.targets[key];
              const pct = target ? Math.min(100, Math.round((value / target) * 100)) : 0;
              const weak = data.tip.step === key;
              return (
                <div key={key} className={`${panel} p-4 ${weak ? 'border-[#c9a13b]' : ''}`}>
                  <div className="text-[15px] text-[#a8a395] mb-1">{label}</div>
                  <div className="text-2xl font-bold tabular-nums">
                    {value}<span className="text-[16px] font-normal text-[#8c8779]"> / {target}</span>
                  </div>
                  <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden my-2">
                    <div className={`h-full rounded-full ${pct >= 100 ? 'bg-[#3d8547]' : weak ? 'bg-[#c9a13b]' : 'bg-[#2f6f8f]'}`} style={{ width: `${Math.max(pct, value ? 3 : 0)}%` }} />
                  </div>
                  <div className="text-[13px] text-[#8c8779]">{how}. Last week: {prev ? prev.funnel[key] : 0}</div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Talking (email)', value: data.pipeline.talking, href: '/admin/dashboard/replies' },
              { label: 'Meetings now', value: data.pipeline.meeting, href: '/admin/dashboard/replies' },
              { label: 'Won so far', value: data.pipeline.won, href: '/admin/dashboard/replies' },
              { label: 'Demos waiting for your OK', value: data.pipeline.demosWaiting, href: '/admin/dashboard/demos' },
            ].map((p) => (
              <Link key={p.label} href={p.href} className={`${panel} p-3 hover:bg-white/[0.04]`}>
                <div className="text-xl font-bold tabular-nums">{p.value}</div>
                <div className="text-[14px] text-[#a8a395]">{p.label}</div>
              </Link>
            ))}
          </div>

          <div className={`${panel} p-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="font-semibold">Numbers the system cannot see <span className="font-normal text-[14px] text-[#a8a395]">(added on top of what it counts)</span></h2>
              <select className={`${input} w-auto`} value={week?.start || ''} onChange={(e) => setWeekStart(e.target.value)}>
                {data.weeks.map((w) => <option key={w.start} value={w.start}>{w.current ? 'This week' : weekLabel(w.start)}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-3">
              {MANUAL.map(({ key, label }) => (
                <label key={key} className="block">
                  <span className="block text-[14px] text-[#a8a395] mb-1">{label}{key === 'liRequests' || key === 'videos' ? ` (target ${data.targets[key]})` : ''}</span>
                  <input className={input} type="number" min={0} value={typed[key] ?? ''} onChange={(e) => setTyped({ ...typed, [key]: e.target.value })} />
                </label>
              ))}
            </div>
            <textarea className={`${textarea} mb-3`} rows={2} placeholder="A note for this week (what you tried, what worked)" value={typed.note ?? ''} onChange={(e) => setTyped({ ...typed, note: e.target.value })} />
            <button className={primaryButton} onClick={saveWeek} disabled={busy}><Save className="w-4 h-4" />Save the week</button>
          </div>

          <div className={`${panel} p-4 overflow-x-auto`}>
            <h2 className="font-semibold mb-3">Last 8 weeks</h2>
            <table className="w-full text-[15px] tabular-nums">
              <thead>
                <tr className="text-left text-[#a8a395]">
                  <th className="py-1.5 pr-3 font-medium">Week</th>
                  {STEPS.map((s) => <th key={s.key} className="py-1.5 px-2 font-medium text-right">{s.label}</th>)}
                  <th className="py-1.5 px-2 font-medium text-right">LinkedIn requests</th>
                  <th className="py-1.5 pl-2 font-medium text-right">Videos</th>
                </tr>
              </thead>
              <tbody>
                {data.weeks.map((w) => (
                  <tr key={w.start} className="border-t border-[#3a372f]" title={w.manual.note || undefined}>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{w.current ? 'This week' : weekLabel(w.start)}</td>
                    {STEPS.map((s) => (
                      <td key={s.key} className={`py-1.5 px-2 text-right ${w.funnel[s.key] >= data.targets[s.key] && data.targets[s.key] ? 'text-[#6fbf73]' : ''}`}>{w.funnel[s.key]}</td>
                    ))}
                    <td className="py-1.5 px-2 text-right">{w.auto.liRequests + w.manual.liRequests}</td>
                    <td className="py-1.5 pl-2 text-right">{w.manual.videos}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[13px] text-[#8c8779] mt-2">Green: the week reached its target. Messages = {cur.auto.emails} emails + {cur.auto.liSent} LinkedIn messages this week.</p>
          </div>

          <div className={`${panel} p-4`}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-semibold flex items-center gap-2"><Target className="w-4 h-4" />Weekly targets</h2>
              {!targets && <button className={plainButton} onClick={() => setTargets(Object.fromEntries(TARGETS.map(({ key }) => [key, String(data.targets[key])])))}>Change</button>}
            </div>
            {targets ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
                  {TARGETS.map(({ key, label }) => (
                    <label key={key} className="block">
                      <span className="block text-[14px] text-[#a8a395] mb-1">{label}</span>
                      <input className={input} type="number" min={0} value={targets[key]} onChange={(e) => setTargets({ ...targets, [key]: e.target.value })} />
                    </label>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button className={primaryButton} onClick={saveTargets} disabled={busy}><Save className="w-4 h-4" />Save targets</button>
                  <button className={plainButton} onClick={() => setTargets(null)}>Cancel</button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-[15px] text-[#e2ded2]">
                {TARGETS.map(({ key, label }) => <span key={key}>{label}: <b className="tabular-nums">{data.targets[key]}</b></span>)}
              </div>
            )}
          </div>
        </div>
      )}

      {(tab === 'auto' || tab === 'deals') && !closing && <Loader2 className="w-6 h-6 animate-spin text-[#8c8779]" />}
      {tab === 'auto' && closing && <Autopilot data={closing} onData={(d) => { setClosing(d); load(); }} />}
      {tab === 'deals' && closing && <Deals data={closing} onData={(d) => { setClosing(d); load(); }} />}

      {tab === 'kit' && (
        <div className="space-y-5">
          <div className={`${panel} p-4`}>
            <h2 className="font-semibold mb-1">The offer</h2>
            <p className="text-lg mb-1">&ldquo;{OFFER.line}&rdquo;</p>
            <p className="text-[16px] text-[#e2ded2] mb-3">{OFFER.promise}</p>
            <div className="grid sm:grid-cols-2 gap-4 text-[15px] text-[#e2ded2]">
              <div>
                <div className="font-medium mb-1">How it goes</div>
                <ol className="list-decimal pl-5 space-y-0.5">{OFFER.steps.map((s) => <li key={s}>{s}</li>)}</ol>
              </div>
              <div>
                <div className="font-medium mb-1">Follow-up order</div>
                <ul className="list-disc pl-5 space-y-0.5">{OFFER.sequence.map((s) => <li key={s}>{s}</li>)}</ul>
              </div>
            </div>
          </div>

          <div className={`${panel} p-4`}>
            <h2 className="font-semibold mb-2">Your 3 niches</h2>
            <div className="grid sm:grid-cols-3 gap-3">
              {NICHES.map((n) => (
                <div key={n.name} className="rounded-xl border border-[#3a372f] p-3 text-[15px]">
                  <div className="font-medium mb-1">{n.name}</div>
                  <div className="text-[#e2ded2] mb-1">{n.why}</div>
                  <div className="text-[#a8a395]">{n.show}</div>
                </div>
              ))}
            </div>
          </div>

          {KIT.map((g) => (
            <div key={g.id} className={`${panel} p-4`}>
              <h2 className="font-semibold mb-0.5">{g.title}</h2>
              <p className="text-[15px] text-[#a8a395] mb-3">{g.intro}</p>
              <div className="space-y-3">
                {g.items.map((it) => (
                  <div key={it.id} className="rounded-xl border border-[#3a372f] p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                      <div>
                        <div className="font-medium">{it.title}</div>
                        <div className="text-[14px] text-[#a8a395]">{it.use}</div>
                      </div>
                      <CopyButton text={it.text} />
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-[15px] text-[#e2ded2] bg-[#141410] rounded-lg p-3">{it.text}</pre>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <p className="text-[14px] text-[#8c8779]">[Square brackets] you fill in by hand. {'{company}'}, {'{town}'}, {'{type}'} and {'{missing}'} are filled in by Find Companies for each business.</p>
        </div>
      )}

      {tab === 'plan' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[16px] text-[#e2ded2]">
              {data.startedOn ? `Started ${data.startedOn}: day ${day} of 30.` : 'Tick the first step to start the 30 days.'} {planDone} of {planAll} steps done.
            </p>
            {data.startedOn && (
              <button className={plainButton} disabled={busy} onClick={async () => {
                if (!window.confirm('Clear all ticks and start the 30 days again?')) return;
                setBusy(true);
                try { setData((await growthApi.restart()).data.data); } catch (e) { setError(apiMessage(e, 'Could not restart.')); } finally { setBusy(false); }
              }}><RotateCw className="w-4 h-4" />Start again</button>
            )}
          </div>
          {PLAN.map((w) => (
            <div key={w.week} className={`${panel} p-4`}>
              <h2 className="font-semibold mb-2">{w.week}</h2>
              <ul className="space-y-1.5">
                {w.steps.map((s) => {
                  const done = data.checks.includes(s.id);
                  return (
                    <li key={s.id} className="flex items-start gap-2.5">
                      <button
                        type="button"
                        aria-label={done ? 'Mark as not done' : 'Mark as done'}
                        onClick={() => toggle(s.id)}
                        className={`mt-0.5 w-5 h-5 shrink-0 rounded-md border flex items-center justify-center ${done ? 'bg-[#3d8547] border-[#3d8547]' : 'border-[#4d4a40]'}`}
                      >
                        {done && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                      <span className={`text-[16px] ${done ? 'text-[#8c8779] line-through' : 'text-[#e2ded2]'}`}>
                        {s.text}
                        {s.where && <> · <Link href={s.where} className="text-[#6fbf73] hover:underline">open</Link></>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
