'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Loader2 } from 'lucide-react';
import { callAgentApi } from '@/lib/api';
import CallCard, { CallRow } from '../call-agent/CallCard';
import PhoneDemos from './PhoneDemos';
import { apiMessage, errorBox, input, label, panel, plainButton, primaryButton, textarea } from '../find-companies/shared';

interface Engine { ok: boolean; message: string; chat: boolean; voice: boolean; voiceKey: boolean; voicePublicKey: boolean; voiceAgents: number; voiceAgentsOf: number; demos: number }
interface State { engine: Engine; demoAuto: boolean; demosWaiting: number; hasKey: boolean; demoCounts?: { made: number; waiting: number; approved: number; sent: number; held: number; failed: number } }
type Only = 'any' | 'ready' | 'approved' | 'sent' | 'held';

const Dot = ({ on }: { on: boolean }) => (
  <span className={`shrink-0 w-6 h-6 rounded-full flex items-center justify-center ${on ? 'bg-[#3d8547] text-white' : 'border border-[#e0b84a] text-[#e0b84a]'}`}>
    {on ? <Check className="w-3.5 h-3.5" /> : '!'}
  </span>
);

/**
 * Demos: every company that said yes on the phone gets its own demo (its dashboard, its chat and voice assistant,
 * trained with its details). Made here by itself; the email with the login is read and approved here too.
 */
export default function DemosPage() {
  const [s, setS] = useState<State | null>(null);
  const [data, setData] = useState<{ items: CallRow[]; total: number; pages: number } | null>(null);
  const [only, setOnly] = useState<Only>('any');
  const [page, setPage] = useState(1);
  const [chatKey, setChatKey] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [busy, setBusy] = useState('');
  const [setup, setSetup] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [state, list] = await Promise.all([callAgentApi.state(), callAgentApi.list({ show: 'done', demo: only, page })]);
      setS(state.data.data);
      setData(list.data.data);
      setError('');
    } catch (err) {
      setError(apiMessage(err, 'Could not load the demos.'));
    }
  }, [only, page]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const run = async (what: string, work: () => Promise<unknown>, done: string) => {
    setBusy(what);
    setError('');
    setNote('');
    try {
      await work();
      setNote(done);
      await load();
    } catch (err) {
      setError(apiMessage(err, 'That did not work.'));
    } finally {
      setBusy('');
    }
  };
  const spin = (what: string) => busy === what && <Loader2 className="w-4 h-4 animate-spin" />;
  const e = s?.engine;
  const allGood = !!e && e.ok && e.chat && e.voice;

  return (
    <div className="max-w-[1550px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 text-[#f6f4ee]">
      <h1 className="text-xl font-medium">Demos</h1>
      <p className="text-sm text-[#b3ae9f] mb-5">
        A company that says yes on the phone gets its own demo, made here by itself: its dashboard, and an assistant that answers by chat and voice as that company,
        trained with its details and its website. You read the email with the login, approve it, and it goes out in the company's own daytime.
      </p>

      {error && <div className={`${errorBox} mb-4`}>{error}</div>}
      {note && <p className="mb-4 text-[16px] text-[#8fd18c]">{note}</p>}

      <PhoneDemos />

      <NewDemo busy={busy} run={run} engineOk={!!e?.ok} onMade={() => { setOnly('any'); setPage(1); }} />
      {!s && !error && <p className="flex items-center gap-2 text-[#b3ae9f]"><Loader2 className="w-4 h-4 animate-spin" /> Loading</p>}

      {allGood && !setup && (
        <div className={`${panel} p-3 mb-4 flex flex-wrap items-center gap-3 text-[16px]`}>
          <Dot on />
          <p className="flex-1">Everything is working: demo maker, chat and voice. {s?.demoAuto ? 'Emails go out by themselves.' : 'Emails wait for your OK.'}</p>
          <button onClick={() => setSetup(true)} className={plainButton}>Settings</button>
        </div>
      )}
      {e && (!allGood || setup) && (
        <div className={`${panel} p-4 mb-6`}>
          <p className="text-[18px] font-semibold mb-3">What makes the demos</p>
          <div className="space-y-3 text-[16px] text-[#e2ded2]">
            <div className="flex gap-3">
              <Dot on={e.ok} />
              <p>{e.ok ? `The demo maker is running. ${e.demos} ${e.demos === 1 ? 'demo' : 'demos'} made so far.` : `The demo maker is not answering: ${e.message || 'no answer'} It runs on the same server as this website; update it there, then reload this page.`}</p>
            </div>
            {e.ok && (
              <>
                <div className="flex gap-3">
                  <Dot on={e.chat} />
                  <div className="flex-1">
                    <p>{e.chat ? 'Chat: the assistant in each demo can answer by chat and read the company\'s website.' : 'Chat is not ready. The assistant needs its AI key (Anthropic, console.anthropic.com, API keys). Type it once:'}</p>
                    {!e.chat && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        <input type="password" autoComplete="off" value={chatKey} onChange={ev => setChatKey(ev.target.value)} placeholder="Paste the AI key" className={`${input} max-w-[360px]`} />
                        <button onClick={() => run('chat', async () => { await callAgentApi.saveEngine({ chatKey: chatKey.trim() }); setChatKey(''); }, 'Saved.')} disabled={!!busy || chatKey.trim().length < 20} className={primaryButton}>
                          {spin('chat')} Save
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex gap-3">
                  <Dot on={e.voice} />
                  <div className="flex-1">
                    <p>
                      {e.voice
                        ? 'Voice: a visitor can talk to the assistant in each demo.'
                        : !s?.hasKey
                          ? 'Voice is not ready. First add the voice key on the Call agent page (step 1).'
                          : !e.voicePublicKey
                            ? 'Voice is not ready. It uses the voice key you already saved, and needs one more: a public key from the same voice platform account (API Keys, Public Keys). On that key, add crm.greatodeal.tech to the allowed domains and leave reCAPTCHA off. Type the key once:'
                            : `Voice is not ready: the assistants are not made yet (${e.voiceAgents} of ${e.voiceAgentsOf}). Press the button once.`}
                    </p>
                    {e.voice && (
                      <button onClick={() => run('voice', () => callAgentApi.setUpEngineVoice(), 'The voice assistants are updated.')} disabled={!!busy} className={`${plainButton} mt-2`}>
                        {spin('voice')} {busy === 'voice' ? 'Updating (about a minute)' : 'Update the voice assistants'}
                      </button>
                    )}
                    {!e.voice && s?.hasKey && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        {!e.voicePublicKey && <input type="password" autoComplete="off" value={publicKey} onChange={ev => setPublicKey(ev.target.value)} placeholder="Paste the public key" className={`${input} max-w-[360px]`} />}
                        <button
                          onClick={() => run('voice', async () => { if (publicKey.trim()) await callAgentApi.saveEngine({ voicePublicKey: publicKey.trim() }); setPublicKey(''); await callAgentApi.setUpEngineVoice(); }, 'The voice assistants are ready.')}
                          disabled={!!busy || (!e.voicePublicKey && publicKey.trim().length < 8)} className={primaryButton}>
                          {spin('voice')} {busy === 'voice' ? 'Setting up (about a minute)' : 'Set up the voice'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex gap-3 items-start">
                  <Dot on />
                  <div className="flex-1">
                    <p>
                      {s?.demoAuto
                        ? 'Emails go out by themselves: no OK from you. Each one waits only for the company\'s own daytime.'
                        : 'Emails wait for your OK: you read each one below and approve it. It then goes out in the company\'s own daytime.'}
                    </p>
                    <button onClick={() => run('auto', () => callAgentApi.saveEngine({ auto: !s?.demoAuto }), 'Saved.')} disabled={!!busy} className={`${plainButton} mt-2`}>
                      {spin('auto')} {s?.demoAuto ? 'Ask me first' : 'Send them by themselves, without asking me'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {s?.demoCounts && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
          {([['any', 'Demos made', s.demoCounts.made], ['ready', 'Waiting for your OK', s.demoCounts.waiting], ['approved', 'Approved, going at their time', s.demoCounts.approved],
            ['sent', 'Emails sent', s.demoCounts.sent], ['held', 'Held back', s.demoCounts.held]] as [Only, string, number][]).map(([key, name, n]) => (
            <button key={key} onClick={() => { setOnly(key); setPage(1); }} className={`${panel} p-3 text-left ${only === key ? '!border-[#8fd18c]' : ''}`}>
              <p className="text-[24px] font-semibold">{n}</p>
              <p className="text-sm text-[#b3ae9f]">{name}</p>
            </button>
          ))}
        </div>
      )}
      {!!s?.demoCounts?.failed && <p className="mb-4 text-[16px] text-[#e0705f]">{s.demoCounts.failed} could not be made. They are in All demos, marked Not sent.</p>}
      {!!s?.demoCounts?.waiting && (
        <div className={`${panel} p-3 mb-4 flex flex-wrap items-center gap-3 !border-[#8fd18c]`}>
          <p className="flex-1 text-[16px]">{s.demoCounts.waiting} {s.demoCounts.waiting === 1 ? 'demo waits' : 'demos wait'} for your OK. One press approves all; each email goes out in its own company's daytime.</p>
          <button onClick={() => run('all', () => callAgentApi.approveAllDemos(), 'Approved. Each one goes out at its company\'s time.')} disabled={!!busy} className={primaryButton}>
            {spin('all')} Approve all ({s.demoCounts.waiting})
          </button>
        </div>
      )}

      {data && data.items.length === 0 && (
        <div className={`${panel} p-4 text-[16px] text-[#e2ded2] space-y-2`}>
          <p className="font-semibold">{only === 'ready' ? 'No demo is waiting for your OK.' : only === 'any' ? 'No demo is made yet.' : 'Nothing here yet.'}</p>
          <p>A demo is made by itself after a company says yes on the phone: first every page of its website is read and the chat and phone assistant learn it, then the demo is made (a few minutes). No website, or it cannot be read: no demo, and you are told. To make one now, open Calls, press Hot, and on the company's card press Make the demo.</p>
          <Link href="/admin/dashboard/calls" className="inline-block font-semibold text-[#8fd18c] hover:underline">Open Calls</Link>
        </div>
      )}
      {data && data.items.length > 0 && <ul className="space-y-3">{data.items.map(c => <CallCard key={c.id} call={c} demoFirst />)}</ul>}
      {data && data.pages > 1 && (
        <div className="flex items-center gap-3 mt-4 text-[16px] text-[#b3ae9f]">
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className={plainButton}>Back</button>
          <span>Page {page} of {data.pages}</span>
          <button onClick={() => setPage(p => Math.min(data.pages, p + 1))} disabled={page >= data.pages} className={plainButton}>Next</button>
        </div>
      )}
    </div>
  );
}

const PROMPT_HINT = `What the AI should know and do on calls, chat and WhatsApp. For example:
We are Northwind Clinics, a physiotherapy clinic in Austin. Services: back pain, sports injuries, post-surgery rehab.
Offer a free first assessment. Book Monday to Friday, 8 am to 6 pm. Be warm and short. Ask for name, phone and the problem.`;

/** Make a demo by hand: the company, the email the login goes to, and one prompt that trains calls, chat and WhatsApp. */
function NewDemo({ busy, run, engineOk, onMade }: { busy: string; run: (what: string, work: () => Promise<unknown>, done: string) => Promise<void>; engineOk: boolean; onMade: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ company: '', email: '', website: '', contactName: '', country: '', city: '', kind: '', prompt: '' });
  const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: ev.target.value });
  const freeMail = /@(gmail|yahoo|hotmail|outlook|live|icloud|aol|proton(mail)?)\./i.test(f.email);

  return (
    <div className={`${panel} p-4 mb-4`}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-[16px]"><span className="font-semibold">Make a demo</span> for any company: type its name, the email the login goes to, and one prompt. The calls, chat and WhatsApp of the demo all learn your prompt and every page of its website.</p>
        <button className={open ? plainButton : primaryButton} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Make a demo'}</button>
      </div>
      {open && (
        <div className="grid sm:grid-cols-2 gap-3 mt-4">
          <div><label className={label}>Company name</label><input className={input} value={f.company} onChange={set('company')} placeholder="Northwind Clinics" /></div>
          <div><label className={label}>Email (the login goes here)</label><input className={input} value={f.email} onChange={set('email')} placeholder="owner@northwind.com" /></div>
          <div>
            <label className={label}>Website</label>
            <input className={input} value={f.website} onChange={set('website')} placeholder={freeMail ? 'Add it, or the demo learns only your prompt' : 'Empty: taken from the email address'} />
          </div>
          <div><label className={label}>Contact name</label><input className={input} value={f.contactName} onChange={set('contactName')} placeholder="Lena Park" /></div>
          <div><label className={label}>Kind of business</label><input className={input} value={f.kind} onChange={set('kind')} placeholder="dental clinic, law firm, call center..." /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={label}>City</label><input className={input} value={f.city} onChange={set('city')} /></div>
            <div><label className={label}>Country</label><input className={input} value={f.country} onChange={set('country')} /></div>
          </div>
          <div className="sm:col-span-2">
            <label className={label}>The prompt (one for calls, chat and WhatsApp)</label>
            <textarea className={`${textarea} min-h-[150px]`} value={f.prompt} onChange={set('prompt')} placeholder={PROMPT_HINT} />
          </div>
          {!engineOk && <p className="sm:col-span-2 text-[15px] text-[#e0b84a]">The demo maker is not answering right now. The demo is kept and made by itself as soon as it is back.</p>}
          <div className="sm:col-span-2">
            <button className={primaryButton} disabled={!!busy || f.company.trim().length < 2 || !f.email.includes('@')}
              onClick={() => run('newdemo', async () => {
                await callAgentApi.newDemo(f);
                setF({ company: '', email: '', website: '', contactName: '', country: '', city: '', kind: '', prompt: '' });
                setOpen(false);
                onMade();
              }, 'Started. It reads their website and trains the calls, chat and WhatsApp (a few minutes). It then shows below, waiting for your OK to email the login.')}>
              {busy === 'newdemo' && <Loader2 className="w-4 h-4 animate-spin" />} Make the demo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
