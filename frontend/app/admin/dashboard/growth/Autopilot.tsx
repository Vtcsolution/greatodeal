'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Power, RotateCw, Save, X } from 'lucide-react';
import { closingApi } from '@/lib/api';
import { apiMessage, errorBox, input, panel, plainButton, primaryButton, textarea } from '../find-companies/shared';
import type { Closing } from './types';

/** One switch for the whole sales machine, what each part still needs, the pilot, LinkedIn requests and payments. */
export default function Autopilot({ data, onData }: { data: Closing; onData: (d: Closing) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [li, setLi] = useState({ searches: '', searchPlace: '', invitesPerDay: '20', inviteNote: '', firstDmOn: true });
  const [pilot, setPilot] = useState({ pilotPlan: 'starter', pilotDays: '7' });
  const [links, setLinks] = useState<Record<string, string>>({ starter: '', growth: '', pro: '' });

  useEffect(() => {
    const s = data.outreach.settings;
    setLi({ searches: s.searches, searchPlace: s.searchPlace, invitesPerDay: String(s.invitesPerDay), inviteNote: s.inviteNote, firstDmOn: s.firstDmOn });
    setPilot({ pilotPlan: data.settings.pilotPlan, pilotDays: String(data.settings.pilotDays) });
  }, [data]);

  const run = async (fn: () => Promise<{ data: { data: Closing } }>) => {
    setBusy(true);
    setError('');
    try {
      onData((await fn()).data.data);
    } catch (e) {
      setError(apiMessage(e, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  const parts = data.auto.filter((p) => p.key !== 'pay');
  const allOn = parts.every((p) => p.on);
  const waiting = parts.filter((p) => p.on && !p.ready);

  return (
    <div className="space-y-5">
      {error && <div className={errorBox}>{error}</div>}

      <div className={`${panel} p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="font-semibold text-lg">Run everything by itself</h2>
            <p className="text-[15px] text-[#a8a395]">From finding a company to a paid client, with no step waiting for you. You get a bell and a WhatsApp at every important moment.</p>
          </div>
          <button className={allOn ? plainButton : primaryButton} disabled={busy} onClick={() => run(() => closingApi.setAll(!allOn))}>
            <Power className="w-4 h-4" />{allOn ? 'Switch everything off' : 'Switch everything on'}
          </button>
        </div>
        {waiting.length > 0 && <p className="text-[15px] text-[#c9a13b] mb-3">On, but waiting for something: {waiting.map((p) => p.label).join(', ')}. See below.</p>}
        <ol className="space-y-2">
          {data.auto.map((p, i) => (
            <li key={p.key} className="flex items-start gap-3 rounded-xl border border-[#3a372f] p-3">
              <span className={`mt-0.5 w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[13px] font-semibold ${p.on && p.ready ? 'bg-[#3d8547] text-white' : p.on ? 'bg-[#c9a13b] text-[#1a1914]' : 'bg-[#4d4a40] text-[#e2ded2]'}`}>
                {p.on && p.ready ? <Check className="w-3.5 h-3.5" /> : i + 1}
              </span>
              <div className="min-w-0">
                <div className="font-medium">{p.label} <span className="text-[13px] font-normal text-[#a8a395]">· {p.on ? (p.ready ? 'running' : 'on, waiting') : 'off'}</span></div>
                <div className="text-[14px] text-[#a8a395]">{p.what}</div>
                {p.on && !p.ready && p.missing && (
                  <div className="text-[14px] text-[#c9a13b] mt-0.5">
                    Needs: {p.missing}{p.href && <> <Link href={p.href} className="underline">Open</Link></>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className={`${panel} p-4`}>
        <h2 className="font-semibold mb-1">The free pilot</h2>
        <p className="text-[15px] text-[#a8a395] mb-3">When someone says yes (in an email, on LinkedIn, or by pressing a plan in their demo), their demo goes live on this plan for these days. Two days before the end they get its real numbers and the pay links.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="block text-[14px] text-[#a8a395] mb-1">Plan during the pilot</span>
            <select className={`${input} w-auto`} value={pilot.pilotPlan} onChange={(e) => setPilot({ ...pilot, pilotPlan: e.target.value })}>
              {(data.plans.length ? data.plans : [{ key: 'starter', label: 'Starter' }, { key: 'growth', label: 'Growth' }, { key: 'pro', label: 'Pro' }]).map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-[14px] text-[#a8a395] mb-1">Days</span>
            <input className={`${input} w-24`} type="number" min={3} max={30} value={pilot.pilotDays} onChange={(e) => setPilot({ ...pilot, pilotDays: e.target.value })} />
          </label>
          <button className={primaryButton} disabled={busy} onClick={() => run(() => closingApi.saveSettings({ pilotPlan: pilot.pilotPlan, pilotDays: Number(pilot.pilotDays) }))}><Save className="w-4 h-4" />Save</button>
        </div>
        {data.plans.length > 0 && (
          <div className="mt-4">
            <div className="font-medium mb-1">Pay link of each plan</div>
            <p className="text-[14px] text-[#a8a395] mb-2">Make a monthly payment link for each plan in your payment service (Stripe Payment Links, PayPal or Paddle) and paste it here. A plan with no link asks them to reply instead. Empty boxes keep the link already saved.</p>
            <div className="grid sm:grid-cols-3 gap-3 mb-2">
              {data.plans.map((p) => (
                <label key={p.key} className="block">
                  <span className="block text-[14px] text-[#a8a395] mb-1">{p.label}, {p.price} {data.currency}/month {p.hasLink ? '· link saved' : '· no link yet'}</span>
                  <input className={input} placeholder="https://" value={links[p.key] || ''} onChange={(e) => setLinks({ ...links, [p.key]: e.target.value })} />
                </label>
              ))}
            </div>
            <button className={plainButton} disabled={busy || !Object.values(links).some((v) => v.trim())} onClick={() => run(async () => { const r = await closingApi.savePayLinks(links); setLinks({ starter: '', growth: '', pro: '' }); return r; })}><Save className="w-4 h-4" />Save links</button>
          </div>
        )}
      </div>

      <div className={`${panel} p-4`}>
        <h2 className="font-semibold mb-1">Payments</h2>
        <p className="text-[15px] text-[#a8a395] mb-3">
          Paste this address into your payment service as its webhook (Stripe: Developers → Webhooks, event checkout.session.completed and invoice.paid; PayPal: Webhooks, PAYMENT.CAPTURE.COMPLETED; Paddle: Notifications, transaction.completed; or Zapier/Make with email, amount, currency). Each payment marks the deal won by the payer&apos;s email and keeps the plan running a month more. Keep it secret.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="text-[13px] bg-[#141410] rounded-lg px-3 py-2 break-all flex-1 min-w-0">{data.payUrl}</code>
          <button className={plainButton} onClick={() => navigator.clipboard.writeText(data.payUrl).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => undefined)}>
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}{copied ? 'Copied' : 'Copy'}
          </button>
          <button className={plainButton} disabled={busy} onClick={() => { if (window.confirm('Make a new address? The old one stops working, so update it in your payment service too.')) run(() => closingApi.newToken()); }}>
            <RotateCw className="w-4 h-4" />New address
          </button>
        </div>
      </div>

      <div className={`${panel} p-4`}>
        <h2 className="font-semibold mb-1">LinkedIn connection requests</h2>
        <p className="text-[15px] text-[#a8a395] mb-3">
          Requests go to the people of your searches, spread over 9:00 to 20:00, and when someone accepts, the AI writes the first DM from their profile. Their answers go to LinkedIn DMs.
          Sent in the last 24 hours: {data.outreach.sentToday}. Accepted so far: {(data.outreach.counts.accepted || 0) + (data.outreach.counts.messaged || 0)}.
        </p>
        <p className="text-[14px] text-[#c9a13b] mb-3">A free LinkedIn account can add a note to a request only about 5 times a month, so leave the note empty unless you have LinkedIn Premium. LinkedIn may restrict accounts that send too many requests: 20 a day is a safe start.</p>
        {data.outreach.settings.inviteError && <div className="text-[14px] text-[#e0705f] mb-3">Last problem: {data.outreach.settings.inviteError}</div>}
        <div className="grid sm:grid-cols-2 gap-3 mb-3">
          <label className="block">
            <span className="block text-[14px] text-[#a8a395] mb-1">Searches, one per line (they take turns)</span>
            <textarea className={textarea} rows={4} placeholder={'real estate broker\nclinic manager\nyacht charter'} value={li.searches} onChange={(e) => setLi({ ...li, searches: e.target.value })} />
          </label>
          <div className="space-y-3">
            <label className="block">
              <span className="block text-[14px] text-[#a8a395] mb-1">Place</span>
              <input className={input} placeholder="Dubai" value={li.searchPlace} onChange={(e) => setLi({ ...li, searchPlace: e.target.value })} />
            </label>
            <label className="block">
              <span className="block text-[14px] text-[#a8a395] mb-1">Requests a day</span>
              <input className={input} type="number" min={1} max={200} value={li.invitesPerDay} onChange={(e) => setLi({ ...li, invitesPerDay: e.target.value })} />
            </label>
          </div>
        </div>
        <label className="block mb-3">
          <span className="block text-[14px] text-[#a8a395] mb-1">Note with the request (optional, up to 300 characters; {'{first_name}'} is filled in)</span>
          <input className={input} maxLength={300} value={li.inviteNote} onChange={(e) => setLi({ ...li, inviteNote: e.target.value })} />
        </label>
        <label className="flex items-center gap-2 mb-3 text-[15px]">
          <input type="checkbox" checked={li.firstDmOn} onChange={(e) => setLi({ ...li, firstDmOn: e.target.checked })} />
          The AI sends the first DM when they accept
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={primaryButton} disabled={busy} onClick={() => run(() => closingApi.saveOutreach({ ...li, invitesPerDay: Number(li.invitesPerDay) }))}><Save className="w-4 h-4" />Save</button>
          <button className={plainButton} disabled={busy} onClick={() => run(() => closingApi.saveOutreach({ inviteOn: !data.outreach.settings.inviteOn }))}>
            {data.outreach.settings.inviteOn ? <><X className="w-4 h-4" />Stop requests</> : <><Power className="w-4 h-4" />Start requests</>}
          </button>
        </div>
        {data.outreach.recent.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-[14px]">
              <tbody>
                {data.outreach.recent.slice(0, 12).map((r) => (
                  <tr key={r.person_id} className="border-t border-[#3a372f]">
                    <td className="py-1.5 pr-3">{r.profile_url ? <a href={r.profile_url} target="_blank" rel="noreferrer" className="hover:underline">{r.name}</a> : r.name}</td>
                    <td className="py-1.5 pr-3 text-[#a8a395]">{r.headline}</td>
                    <td className="py-1.5 text-right whitespace-nowrap">{({ sent: 'Request sent', accepted: 'Accepted', messaged: 'First DM sent', failed: 'Failed', skipped: 'Skipped' } as Record<string, string>)[r.state] || r.state}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
