'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { callAgentApi } from '@/lib/api';
import CallCard, { CallRow, OUTCOME_LABELS, TEMPS } from '../call-agent/CallCard';
import { apiMessage, chip, errorBox, plainButton } from '../find-companies/shared';

const FILTERS = ['', 'interested', 'callback', 'not_interested', 'no_answer', 'voicemail', 'gatekeeper', 'do_not_call'];

/** Calls: every call the AI agent made, and every call somebody made to us, with the recording and the words. */
export default function CallsPage() {
  const [show, setShow] = useState<'done' | 'in'>('done');
  const [outcome, setOutcome] = useState('');
  const [temp, setTemp] = useState('');
  const [page, setPage] = useState(1);
  const [waiting, setWaiting] = useState(false);
  const [data, setData] = useState<{ items: CallRow[]; total: number; pages: number; crmReady?: boolean } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await callAgentApi.list({ show, outcome: show === 'done' ? outcome : '', temp, page, demo: waiting ? 'ready' : '' });
      setData(res.data.data);
      setError('');
    } catch (err) {
      setError(apiMessage(err, 'Could not load the calls.'));
    }
  }, [show, outcome, temp, page, waiting]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [load]);

  const pick = (next: 'done' | 'in') => {
    setShow(next);
    setOutcome('');
    setTemp('');
    setPage(1);
  };

  return (
    <div className="max-w-[1550px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 text-[#f6f4ee]">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-medium">Calls</h1>
          <p className="text-sm text-[#b3ae9f]">Every call, with how it went, how hot the lead is (0 to 100%), the recording and the words that were said. Test calls to your own phone are here too.</p>
        </div>
        <Link href="/admin/dashboard/call-agent" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#8fd18c] hover:underline">
          <ArrowLeft className="w-4 h-4" /> Call agent
        </Link>
      </div>

      <div className="flex flex-wrap gap-2 mb-3">
        <button onClick={() => pick('done')} className={chip(show === 'done')}>Calls to companies</button>
        <button onClick={() => pick('in')} className={chip(show === 'in')}>Calls to us</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="text-[16px] text-[#b3ae9f] mr-1">How hot:</span>
        <button onClick={() => { setTemp(''); setPage(1); }} className={chip(temp === '')}>All</button>
        {Object.keys(TEMPS).map(t => (
          <button key={t} onClick={() => { setTemp(t); setPage(1); }} className={chip(temp === t)}>{TEMPS[t].label.replace(' lead', '')}</button>
        ))}
      </div>
      {show === 'done' && (
        <div className="flex flex-wrap gap-2 mb-3">
          <button onClick={() => { setWaiting(!waiting); setPage(1); }} className={chip(waiting)}>Demos waiting for your OK</button>
        </div>
      )}
      {show === 'done' && (
        <div className="flex flex-wrap gap-2 mb-4">
          {FILTERS.map(f => (
            <button key={f || 'all'} onClick={() => { setOutcome(f); setPage(1); }} className={chip(outcome === f)}>{f ? OUTCOME_LABELS[f].label : 'All'}</button>
          ))}
        </div>
      )}

      {error && <div className={`${errorBox} mb-4`}>{error}</div>}
      {!data && !error && <p className="flex items-center gap-2 text-[#b3ae9f]"><Loader2 className="w-4 h-4 animate-spin" /> Loading</p>}
      {data && data.items.length === 0 && waiting && show === 'done' && (
        <div className="rounded-xl border border-[#e0b84a] bg-[#141410] p-4 text-[16px] text-[#e2ded2] space-y-2">
          {data.crmReady ? (
            <>
              <p className="font-semibold text-[#e0b84a]">No demo is waiting for your OK right now.</p>
              <p>A demo is made by itself within about 5 minutes after a company says yes on the phone. To make one now: press this button off, press Hot, and on the company's card press Make the demo. It takes up to 2 minutes. Then See the email and Approve show on that card.</p>
            </>
          ) : (
            <>
              <p className="font-semibold text-[#e0b84a]">No demo can be made yet: the demo CRM is not connected.</p>
              <p>Open Call agent and do step 4, Connect the demo CRM: the CRM address and the shared key. After that, demos are made by themselves and show here with the email to read and approve.</p>
              <Link href="/admin/dashboard/call-agent" className="inline-block font-semibold text-[#8fd18c] hover:underline">Open Call agent, step 4</Link>
            </>
          )}
        </div>
      )}
      {data && data.items.length === 0 && !(waiting && show === 'done') && (
        <p className="text-[16px] text-[#b3ae9f]">{show === 'in' ? 'Nobody has phoned yet. When somebody calls your number, the call shows here.' : 'No calls yet. They show here as soon as the agent phones a company.'}</p>
      )}
      {data && data.items.length > 0 && <ul className="space-y-3">{data.items.map(c => <CallCard key={c.id} call={c} />)}</ul>}
      {data && data.pages > 1 && (
        <div className="flex items-center gap-3 mt-4 text-[16px] text-[#b3ae9f]">
          <button onClick={() => setPage(page - 1)} disabled={page <= 1} className={plainButton}>Back</button>
          Page {page} of {data.pages}
          <button onClick={() => setPage(page + 1)} disabled={page >= data.pages} className={plainButton}>Next</button>
        </div>
      )}
    </div>
  );
}
