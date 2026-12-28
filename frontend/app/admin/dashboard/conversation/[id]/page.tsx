'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, Send } from 'lucide-react';
import { companyFinderApi, mailboxApi } from '@/lib/api';
import { apiMessage, errorBox, panel, plainButton, primaryButton, when } from '../../find-companies/shared';

interface Item { side: 'us' | 'them'; kind: string; from: string; to: string; subject: string; text: string; at: string | null; opens?: number }
interface Thread { company: { id: number; name: string; email: string; place: string; unsubscribed: boolean }; items: Item[]; replyTo: string; replySubject: string }

const field = 'w-full rounded-xl border border-[#3a372f] bg-[#141410] px-3 py-2 text-[16px] text-[#f6f4ee] placeholder:text-[#8c8779] focus:outline-none focus:border-[#8fd18c]';

/** Emails with one company, shown like a chat: ours on the right, theirs on the left, and a box to answer. */
export default function ConversationPage() {
  const id = String(useParams().id || '');
  const router = useRouter();
  const [t, setT] = useState<Thread | null>(null);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const started = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  const take = useCallback((thread: Thread) => {
    setT(thread);
    if (!started.current) {
      started.current = true;
      setTo(thread.replyTo);
      setSubject(thread.replySubject);
      setTimeout(() => end.current?.scrollIntoView({ block: 'end' }), 50);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      take((await companyFinderApi.mail(id)).data.data);
      setError('');
    } catch (err) {
      setError(apiMessage(err, 'Could not load the emails.'));
    }
  }, [id, take]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  // Reads the mailbox now (not only the saved emails), then shows the conversation again
  const checkNow = async () => {
    setChecking(true);
    setError('');
    setNote('');
    try {
      const before = t?.items.filter((m) => m.side === 'them').length || 0;
      const r = (await mailboxApi.check()).data.data as { enabled: boolean; failingSince: string | null; lastError: string };
      const thread = (await companyFinderApi.mail(id)).data.data as Thread;
      take(thread);
      if (!r.enabled || r.failingSince) setError(`Replies are not coming in: ${r.lastError}`);
      else {
        const now = thread.items.filter((m) => m.side === 'them').length;
        setNote(now > before ? 'A new email from them is shown above.' : 'Checked the mailbox: no new email from them.');
      }
    } catch (err) {
      setError(apiMessage(err, 'Could not check the mailbox.'));
    } finally {
      setChecking(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      take((await companyFinderApi.sendMail(id, { to, subject, body })).data.data);
      setBody('');
      setNote('Sent.');
      setTimeout(() => end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }), 50);
    } catch (err) {
      setError(apiMessage(err, 'Could not send it.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-[900px] mx-auto px-4 py-6 sm:px-6 lg:py-8 text-[#f6f4ee]">
      <button onClick={() => router.back()} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#8fd18c] hover:underline mb-3">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      <h1 className="text-xl font-medium">{t ? `Emails with ${t.company.name}` : 'Emails'}</h1>
      {t && <p className="text-sm text-[#b3ae9f] mb-5">{[t.company.place, t.company.email].filter(Boolean).join(' · ')}</p>}
      {!t && !error && <p className="flex items-center gap-2 text-[#b3ae9f] mt-4"><Loader2 className="w-4 h-4 animate-spin" /> Loading</p>}

      {t && t.items.length === 0 && <div className={`${panel} p-4 text-[16px] text-[#e2ded2]`}>No email yet with this company. Write the first one below.</div>}
      {t && (
        <ul className="space-y-3">
          {t.items.map((m, i) => (
            <li key={i} className={`flex ${m.side === 'us' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] rounded-2xl border p-3 ${m.side === 'us' ? 'bg-[#1d2b1f] border-[#2f4a33]' : 'bg-[#201f1a] border-[#3a372f]'}`}>
                <p className="text-sm text-[#b3ae9f]">
                  <span className={`font-semibold ${m.side === 'us' ? 'text-[#8fd18c]' : 'text-[#e0b84a]'}`}>{m.side === 'us' ? `You: ${m.kind}` : t.company.name}</span>
                  {m.at ? ` · ${when(m.at)}` : ''}
                  {m.side === 'us' && m.to ? ` · to ${m.to}` : ''}
                  {m.side === 'them' && m.from ? ` · ${m.from}` : ''}
                  {m.side === 'us' && typeof m.opens === 'number' ? ` · ${m.opens > 0 ? `opened ${m.opens} ${m.opens === 1 ? 'time' : 'times'}` : 'not opened yet'}` : ''}
                </p>
                {m.subject && <p className="mt-1 text-[16px] font-semibold">{m.subject}</p>}
                <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-[16px] leading-relaxed text-[#e2ded2]">{m.text || '(no words)'}</pre>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div ref={end} />

      {t && (
        <div className={`${panel} p-4 mt-5`}>
          <p className="text-[18px] font-semibold mb-3">Write to them</p>
          {t.company.unsubscribed ? (
            <p className="text-[16px] text-[#e0705f]">They asked for no more emails, so you cannot write to them from here.</p>
          ) : (
            <div className="space-y-2">
              <input value={to} onChange={e => setTo(e.target.value)} placeholder="Their email address" className={field} />
              <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Subject" maxLength={300} className={field} />
              <textarea value={body} onChange={e => setBody(e.target.value)} placeholder="Your message" rows={6} maxLength={10000} className={field} />
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={send} disabled={busy || !to.trim() || !subject.trim() || !body.trim()} className={primaryButton}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {busy ? 'Sending' : 'Send the email'}
                </button>
                <button onClick={checkNow} disabled={busy || checking} className={plainButton}>{checking ? 'Checking the mailbox' : 'Check for new emails'}</button>
                {note && <span className="text-[16px] text-[#8fd18c]">{note}</span>}
              </div>
            </div>
          )}
          {error && <div className={`${errorBox} mt-3`}>{error}</div>}
        </div>
      )}
      {!t && error && <div className={errorBox}>{error}</div>}
    </div>
  );
}
