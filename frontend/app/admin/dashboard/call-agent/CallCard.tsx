'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Mail } from 'lucide-react';
import { callAgentApi, companyFinderApi } from '@/lib/api';
import { plainButton, when } from '../find-companies/shared';

export interface CallRow {
  id: string;
  provider?: string;
  companyId: string;
  name: string;
  town: string;
  country: string;
  website: string;
  phone: string;
  status: 'queued' | 'calling' | 'done' | 'failed' | 'cancelled';
  mode: 'auto' | 'hand' | 'test' | 'inbound' | 'demo';
  callAfter: string | null;
  localTime: string;
  startedAt: string | null;
  seconds: number;
  outcome: string;
  summary: string;
  nextStep: string;
  contactName: string;
  contactEmail: string;
  callbackTime: string;
  transcript: string;
  recordingUrl: string;
  error: string;
  infoNote: string;
  demoNote?: string;
  demoUrl?: string;
  demoState?: string;
  hasDemo?: boolean;
  result?: string;
  demoActivity?: { kind: string; text: string; at: string }[];
  demoActivityTotal?: number;
  demoSendAt?: string | null;
  demoLocal?: string;
  leadScore: number | null;
  leadTemp: '' | 'hot' | 'warm' | 'cold';
  leadReason: string;
  tries: number;
}

export const OUTCOME_LABELS: Record<string, { label: string; color: string }> = {
  interested: { label: 'Wants the details', color: '#8fd18c' },
  callback: { label: 'Call back', color: '#e0b84a' },
  not_interested: { label: 'Said no', color: '#e0705f' },
  do_not_call: { label: 'Do not call again', color: '#e0705f' },
  voicemail: { label: 'Voicemail', color: '#b3ae9f' },
  no_answer: { label: 'No answer', color: '#b3ae9f' },
  wrong_number: { label: 'Wrong number', color: '#b3ae9f' },
  gatekeeper: { label: 'Owner not there', color: '#e0b84a' },
  inbound: { label: 'Call to us', color: '#8fd18c' },
  unknown: { label: 'Talked, no clear end', color: '#b3ae9f' },
  failed: { label: 'Did not start', color: '#e0705f' },
};

export const TEMPS: Record<string, { label: string; color: string }> = {
  hot: { label: 'Hot lead', color: '#e0705f' },
  warm: { label: 'Warm lead', color: '#e0b84a' },
  cold: { label: 'Cold lead', color: '#7aa7d9' },
};

export const length = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`);

/** One finished call: how it went, what was said, the recording and the words. */
export default function CallCard({ call, demoFirst = false }: { call: CallRow; demoFirst?: boolean }) {
  const [open, setOpen] = useState(true);
  const [sentNote, setSentNote] = useState('');
  const [sending, setSending] = useState(false);
  const infoNote = sentNote || call.infoNote;
  const sendAgain = async () => {
    setSending(true);
    try {
      const res = await callAgentApi.sendInfo(String(call.id));
      setSentNote(res.data.data.infoNote || '');
    } catch {
      setSentNote('Not sent: could not reach the server. Try again.');
    } finally {
      setSending(false);
    }
  };
  const [demo, setDemo] = useState<{ demoNote: string; demoUrl: string; demoState: string; demoSendAt: string | null; demoLocal: string; hasDemo?: boolean } | null>(null);
  const [making, setMaking] = useState('');
  const [more, setMore] = useState(false);
  const [preview, setPreview] = useState<{ to: string; subject: string; text: string } | null>(null);
  const [brief, setBrief] = useState<string | null>(null);
  const [trainNote, setTrainNote] = useState('');
  const training = async (what: 'load' | 'save' | 'open') => {
    setMaking(what);
    setTrainNote('');
    try {
      if (what === 'load') setBrief((await callAgentApi.demoTraining(String(call.id))).data.data.brief);
      else if (what === 'save') {
        await callAgentApi.saveDemoTraining(String(call.id), brief || '');
        setTrainNote('Saved. The assistant uses it from the next message and the next call.');
      } else window.open((await callAgentApi.openDemo(String(call.id))).data.data.link, '_blank', 'noopener');
    } catch (err: any) {
      setTrainNote(err?.response?.data?.message || 'That did not work. Try again.');
    } finally {
      setMaking('');
    }
  };
  const d = demo || { demoNote: call.demoNote || '', demoUrl: call.demoUrl || '', demoState: call.demoState || '', demoSendAt: call.demoSendAt || null, demoLocal: call.demoLocal || '', hasDemo: !!call.hasDemo };
  const demoStep = async (what: string, work: () => Promise<any>) => {
    setMaking(what);
    try {
      const res = await work();
      if (what === 'preview') setPreview(res.data.data);
      else {
        setDemo(res.data.data);
        if (what !== 'approve') setPreview(null);
      }
    } catch (err: any) {
      setDemo({ ...d, demoNote: `Not sent: ${err?.response?.data?.message || 'could not reach the server. Try again.'}` });
    } finally {
      setMaking('');
    }
  };
  // On the Demos page the email is shown at once, no button to press.
  const canPreview = d.demoState === 'ready' || d.demoState === 'approved' || d.demoState === 'held';
  useEffect(() => {
    if (!demoFirst || !canPreview) return;
    let live = true;
    callAgentApi.demoPreview(String(call.id)).then(res => { if (live) setPreview(res.data.data); }).catch(() => {});
    return () => { live = false; };
  }, [demoFirst, canPreview, call.id]);
  const talked = !!call.companyId && call.status === 'done' && !!call.transcript;
  const o = OUTCOME_LABELS[call.status === 'failed' ? 'failed' : call.outcome || 'unknown'] || OUTCOME_LABELS.unknown;
  const fact = (label: string, value: string, wide = false) =>
    value ? <div className={wide ? 'sm:col-span-2' : ''}><span className="text-[#b3ae9f]">{label}: </span><span className="text-[#f6f4ee]">{value}</span></div> : null;

  const [won, setWon] = useState(call.result === 'won');
  const demoBox = (
    <>
      {(d.demoNote || d.demoState) && (
        <div className="mt-3 rounded-xl border border-[#3a372f] bg-[#141410] p-3">
          <p className={`text-[16px] font-medium ${d.demoState === 'sent' ? 'text-[#8fd18c]' : d.demoNote.startsWith('Not sent') ? 'text-[#e0705f]' : 'text-[#e0b84a]'}`}>
            Demo: {d.demoNote}
            {d.demoState === 'approved' && d.demoLocal && <> Their time: {d.demoLocal}. Your time: {when(d.demoSendAt)}.</>}
          </p>
          {d.hasDemo && (
            <div className="flex flex-wrap gap-2 mt-2">
              {d.demoUrl && <a href={`${d.demoUrl}${d.demoUrl.includes('?') ? '&' : '?'}team=1`} target="_blank" rel="noreferrer" className={plainButton}>Their page: chat and voice</a>}
              <button onClick={() => training('open')} disabled={!!making} className={plainButton}>{making === 'open' ? 'Opening...' : 'Their dashboard'}</button>
              <button onClick={() => (brief === null ? training('load') : setBrief(null))} disabled={!!making} className={plainButton}>
                {making === 'load' ? 'Loading...' : brief === null ? 'Training: what the assistant knows' : 'Hide the training'}
              </button>
            </div>
          )}
          {d.hasDemo && d.demoState === 'sent' && (
            <div className="mt-3 rounded-lg border border-[#2e2c26] bg-[#191915] p-3">
              <p className="text-[15px] font-medium text-[#f3f1ea]">
                What they did in the demo{call.demoActivityTotal ? ` (${call.demoActivityTotal})` : ''}
              </p>
              {call.demoActivity?.length ? (
                <ul className="mt-2 space-y-1.5">
                  {call.demoActivity.map((a, i) => (
                    <li key={i} className="flex flex-wrap gap-x-3 text-[15px]">
                      <span className="text-[#9a968a] shrink-0">{when(a.at)}</span>
                      <span className={a.kind === 'chat' || a.kind === 'call' || a.kind === 'plan' ? 'text-[#8fd18c]' : 'text-[#d9d6cc]'}>{a.text}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-[15px] text-[#9a968a]">Nothing yet. When they open the demo, chat or call, it shows here and the bell tells you.</p>
              )}
            </div>
          )}
          {brief !== null && (
            <div className="mt-3">
              <textarea value={brief} onChange={e => setBrief(e.target.value)} rows={8} maxLength={6000}
                className="w-full rounded-lg border border-[#3a372f] bg-[#1c1b17] p-3 text-[15px] text-[#f6f4ee]" />
              <button onClick={() => training('save')} disabled={!!making} className={`${plainButton} mt-2`}>{making === 'save' ? 'Saving...' : 'Save the training'}</button>
            </div>
          )}
          {trainNote && <p className="mt-2 text-[15px] text-[#e2ded2]">{trainNote}</p>}
          {(d.demoState === 'ready' || d.demoState === 'approved' || d.demoState === 'held') && (
            <div className="flex flex-wrap gap-2 mt-2">
              <button onClick={() => (preview ? setPreview(null) : demoStep('preview', () => callAgentApi.demoPreview(String(call.id))))} disabled={!!making} className={plainButton}>
                {making === 'preview' ? 'Loading...' : preview ? 'Hide the email' : 'See the email'}
              </button>
              {d.demoState !== 'approved' && (
                <button onClick={() => demoStep('approve', () => callAgentApi.approveDemo(String(call.id)))} disabled={!!making} className={`${plainButton} !border-[#8fd18c] !text-[#8fd18c]`}>
                  {making === 'approve' ? 'Saving...' : 'Approve: send it at their time'}
                </button>
              )}
              {d.demoState !== 'held' && (
                <button onClick={() => demoStep('hold', () => callAgentApi.holdDemo(String(call.id)))} disabled={!!making} className={plainButton}>
                  {making === 'hold' ? 'Saving...' : 'Do not send'}
                </button>
              )}
            </div>
          )}
          {preview && (
            <div className="mt-3 rounded-lg border border-[#3a372f] bg-[#1c1b17] p-3 text-[15px]">
              <p><span className="text-[#b3ae9f]">To: </span>{preview.to}</p>
              <p><span className="text-[#b3ae9f]">Subject: </span>{preview.subject}</p>
              <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-[#e2ded2]">{preview.text}</pre>
            </div>
          )}
        </div>
      )}
      {(talked || call.mode === 'demo') && d.demoState !== 'ready' && d.demoState !== 'approved' && (
        <button onClick={() => demoStep('make', () => callAgentApi.sendDemo(String(call.id)))} disabled={!!making} className={`${plainButton} mt-2`}>
          {making === 'make' ? 'Making the demo (up to 2 minutes)...' : d.demoState ? 'Make the demo again (new password)' : 'Make the demo'}
        </button>
      )}
    </>
  );

  return (
    <li className="bg-[#201f1a]/60 rounded-[20px] border border-[#3a372f] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[18px] font-semibold text-[#f6f4ee]">{call.name}</p>
          <p className="text-sm text-[#b3ae9f]">
            {[call.mode === 'demo' ? 'Demo made by hand' : '', [call.town, call.country].filter(Boolean).join(', '), call.phone, when(call.startedAt), call.seconds > 0 ? length(call.seconds) : '', call.tries > 1 ? `call ${call.tries}` : '', call.provider === 'telnyx' ? 'Telnyx line' : call.mode === 'demo' ? '' : 'Retell line']
              .filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {call.companyId && (
            <button
              onClick={async () => {
                const next = won ? 'waiting' : 'won';
                try { await companyFinderApi.setResult(call.companyId, next); setWon(!won); } catch { /* stays as it was */ }
              }}
              className={`${plainButton} ${won ? '!border-[#8fd18c] !bg-[#8fd18c] !text-[#10140f]' : ''}`}
              title={won ? 'Press to undo' : 'They became a customer: no more automatic calls or follow-up emails'}
            >
              {won ? 'Deal closed' : 'Mark deal closed'}
            </button>
          )}
          {call.companyId && (
            <Link href={`/admin/dashboard/conversation/${call.companyId}`} className={`${plainButton} !border-[#8fd18c] !text-[#8fd18c]`}><Mail className="w-4 h-4" /> Emails</Link>
          )}
          <span className="inline-flex items-center h-7 px-3 rounded-full border text-sm font-medium whitespace-nowrap" style={{ color: call.status === 'calling' ? '#e0b84a' : o.color, borderColor: '#4d4a40' }}>
            {call.status === 'calling' ? 'On the call now' : o.label}
          </span>
        </div>
      </div>
      {demoFirst && demoBox}
      {demoFirst && <button onClick={() => setMore(!more)} className={`${plainButton} mt-2`}>{more ? 'Hide the call' : 'The call: summary, words, recording'}</button>}
      {(!demoFirst || more) && (<>
      {call.leadTemp && call.leadScore !== null && (
        <div className="mt-3 rounded-xl border border-[#3a372f] bg-[#141410] p-3">
          <div className="flex items-center justify-between gap-3 text-[16px]">
            <span className="font-semibold" style={{ color: TEMPS[call.leadTemp].color }}>{TEMPS[call.leadTemp].label}</span>
            <span className="font-semibold text-[#f6f4ee]">{call.leadScore}%</span>
          </div>
          <div className="h-2 rounded-full bg-[#3a372f] mt-2"><div className="h-2 rounded-full" style={{ width: `${call.leadScore}%`, background: TEMPS[call.leadTemp].color }} /></div>
          {call.leadReason && <p className="mt-2 text-[15px] text-[#e2ded2]">{call.leadReason}</p>}
        </div>
      )}
      {call.error && <p className="mt-2 text-[16px] text-[#e0705f]">{call.error}</p>}
      {call.summary && <p className="mt-2 text-[16px] text-[#f6f4ee]">{call.summary}</p>}
      <div className="mt-2 grid gap-x-4 gap-y-1 text-[16px] sm:grid-cols-2">
        {fact('Spoke to', call.contactName)}
        {fact('Email', call.contactEmail)}
        {fact('Call back', call.callbackTime)}
        {fact('Next', call.nextStep, true)}
      </div>
      {infoNote && <p className={`mt-2 text-[16px] font-medium ${infoNote.startsWith('Sent') ? 'text-[#8fd18c]' : 'text-[#e0705f]'}`}>Email after the call: {infoNote}</p>}
      {infoNote.startsWith('Not sent') && (
        <button onClick={sendAgain} disabled={sending} className={`${plainButton} mt-2`}>{sending ? 'Sending...' : 'Send the email again'}</button>
      )}
      {!demoFirst && demoBox}
      {(call.transcript || call.recordingUrl) && (
        <div className="mt-3">
          {call.recordingUrl && <audio controls preload="none" src={call.recordingUrl} className="mb-3 w-full" />}
          {call.transcript && <button onClick={() => setOpen(!open)} className={plainButton}>{open ? 'Hide the words' : 'Show the words'}</button>}
          {open && call.transcript && (
            <pre className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[#3a372f] bg-[#141410] p-3 font-sans text-[15px] leading-relaxed text-[#e2ded2]">{call.transcript}</pre>
          )}
        </div>
      )}
      </>)}
    </li>
  );
}
