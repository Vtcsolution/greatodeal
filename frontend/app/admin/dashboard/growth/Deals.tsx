'use client';

import { useState } from 'react';
import { Banknote, Play, RotateCcw, X } from 'lucide-react';
import { closingApi } from '@/lib/api';
import { apiMessage, chip, errorBox, input, panel, plainButton, primaryButton } from '../find-companies/shared';
import type { Closing, Deal } from './types';

const STAGE: Record<Deal['stage'], { label: string; tone: string }> = {
  demo: { label: 'Demo sent', tone: 'bg-[#2f6f8f] text-white' },
  pilot: { label: 'Free pilot', tone: 'bg-[#c9a13b] text-[#1a1914]' },
  won: { label: 'Won', tone: 'bg-[#3d8547] text-white' },
  lost: { label: 'Lost', tone: 'bg-[#4d4a40] text-[#e2ded2]' },
};
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

/** Every demo sent, as a deal: where it stands, and the buttons for what the machine cannot see (a bank transfer). */
export default function Deals({ data, onData }: { data: Closing; onData: (d: Closing) => void }) {
  const [filter, setFilter] = useState<'open' | Deal['stage'] | 'all'>('open');
  const [paying, setPaying] = useState<number | null>(null);
  const [pay, setPay] = useState({ amount: '', currency: 'AED', plan: '' });
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<{ data: { data: Closing; message?: string } }>) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const r = await fn();
      onData(r.data.data);
      if (r.data.message) setNote(r.data.message);
      setPaying(null);
    } catch (e) {
      setError(apiMessage(e, 'Could not do that.'));
    } finally {
      setBusy(false);
    }
  };

  const shown = data.deals.filter((d) => filter === 'all' || (filter === 'open' ? d.stage === 'demo' || d.stage === 'pilot' : d.stage === filter));
  const count = (s: Deal['stage']) => data.deals.filter((d) => d.stage === s).length;
  const revenue = data.deals.reduce((n, d) => n + (Number(d.paid_total) || 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[['Demos sent', count('demo')], ['In free pilot', count('pilot')], ['Won', count('won')], [`Paid so far (${data.currency})`, Math.round(revenue)]].map(([l, v]) => (
          <div key={String(l)} className={`${panel} p-3`}><div className="text-xl font-bold tabular-nums">{v}</div><div className="text-[14px] text-[#a8a395]">{l}</div></div>
        ))}
      </div>
      {!data.settings.isOn && <div className="text-[15px] text-[#c9a13b]">Pilots do not start by themselves while &quot;Pilot, payment, won&quot; is off (Autopilot tab). You can still start one here.</div>}
      {error && <div className={errorBox}>{error}</div>}
      {note && <div className="text-[15px] text-[#c9a13b]">{note}</div>}

      <div className="flex flex-wrap gap-2">
        {(['open', 'pilot', 'demo', 'won', 'lost', 'all'] as const).map((f) => (
          <button key={f} className={chip(filter === f)} onClick={() => setFilter(f)}>{({ open: 'Open', pilot: 'Free pilot', demo: 'Demo sent', won: 'Won', lost: 'Lost', all: 'All' } as Record<string, string>)[f]}</button>
        ))}
      </div>

      {shown.length === 0 && <p className="text-[15px] text-[#a8a395]">Nothing here yet. Every demo that goes out shows up here by itself.</p>}
      <div className="space-y-2">
        {shown.map((d) => (
          <div key={d.id} className={`${panel} p-3`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium flex items-center gap-2 flex-wrap">
                  {d.name || 'A company'}
                  <span className={`text-[12px] px-2 py-0.5 rounded-full ${STAGE[d.stage].tone}`}>{STAGE[d.stage].label}</span>
                  {d.li_chat_id && <span className="text-[12px] text-[#a8a395]">from LinkedIn</span>}
                </div>
                <div className="text-[14px] text-[#a8a395]">
                  {d.email || 'no email'}
                  {d.stage === 'pilot' && d.pilot_until && ` · pilot until ${day(d.pilot_until)}${d.numbers_sent_at ? ' · numbers sent' : ''}`}
                  {d.stage === 'won' && ` · ${d.plan} plan${d.paid_until ? ` until ${day(d.paid_until)}` : ''} · paid ${Math.round(Number(d.paid_total))} ${d.currency}`}
                </div>
                {d.note && <div className="text-[14px] text-[#e2ded2] mt-0.5">{d.note}</div>}
              </div>
              <div className="flex flex-wrap gap-2">
                {(d.stage === 'demo' || d.stage === 'lost') && (
                  <button className={plainButton} disabled={busy} onClick={() => { if (window.confirm(`Start the free pilot for ${d.name}? Their demo goes live and the email goes to ${d.email}.`)) run(() => closingApi.startPilot(d.id)); }}><Play className="w-4 h-4" />Start pilot</button>
                )}
                {d.stage !== 'lost' && <button className={plainButton} disabled={busy} onClick={() => { setPaying(paying === d.id ? null : d.id); setPay({ amount: '', currency: d.currency || 'AED', plan: d.plan }); }}><Banknote className="w-4 h-4" />Mark paid</button>}
                {(d.stage === 'demo' || d.stage === 'pilot') && <button className={plainButton} disabled={busy} onClick={() => run(() => closingApi.setStage(d.id, 'lost'))}><X className="w-4 h-4" />Lost</button>}
                {d.stage === 'lost' && <button className={plainButton} disabled={busy} onClick={() => run(() => closingApi.setStage(d.id, 'demo'))}><RotateCcw className="w-4 h-4" />Open again</button>}
              </div>
            </div>
            {paying === d.id && (
              <div className="flex flex-wrap items-end gap-2 mt-3 pt-3 border-t border-[#3a372f]">
                <label className="block"><span className="block text-[13px] text-[#a8a395] mb-1">Amount</span><input className={`${input} w-28`} type="number" min={0} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
                <label className="block"><span className="block text-[13px] text-[#a8a395] mb-1">Currency</span><input className={`${input} w-20`} value={pay.currency} onChange={(e) => setPay({ ...pay, currency: e.target.value })} /></label>
                <label className="block"><span className="block text-[13px] text-[#a8a395] mb-1">Plan</span>
                  <select className={`${input} w-auto`} value={pay.plan} onChange={(e) => setPay({ ...pay, plan: e.target.value })}>
                    <option value="">By the amount</option>
                    {data.plans.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                  </select>
                </label>
                <button className={primaryButton} disabled={busy || !pay.amount} onClick={() => run(() => closingApi.markPaid(d.id, { amount: Number(pay.amount), currency: pay.currency, plan: pay.plan || undefined }))}>Save payment</button>
              </div>
            )}
          </div>
        ))}
      </div>

      {data.payments.length > 0 && (
        <div className={`${panel} p-4 overflow-x-auto`}>
          <h2 className="font-semibold mb-2">Payments</h2>
          <table className="w-full text-[14px] tabular-nums">
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id} className="border-t border-[#3a372f]">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{day(p.at)}</td>
                  <td className="py-1.5 pr-3">{p.email || 'unknown'}</td>
                  <td className="py-1.5 pr-3">{p.amount} {p.currency}</td>
                  <td className="py-1.5 pr-3 text-[#a8a395]">{p.provider}</td>
                  <td className="py-1.5 text-right">{p.deal_id ? '' : <span className="text-[#c9a13b]">no deal matched</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
