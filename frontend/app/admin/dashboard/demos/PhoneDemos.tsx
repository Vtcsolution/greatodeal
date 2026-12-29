'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Download, Loader2, Phone, Play } from 'lucide-react';
import { phoneDemoApi } from '@/lib/api';
import { apiMessage, errorBox, input, label, noteBox, panel, plainButton, primaryButton, when } from '../find-companies/shared';

interface DemoCall {
  id: number; status: string; from_number: string; sample: string; started_at: string; duration_sec: number; summary: string; label: string;
  details: Record<string, string>; emergency: boolean; alerted_at: string | null; booked: string; has_recording: boolean; transcript: string;
}
interface Booking { id: number; slot_text: string; name: string; phone: string; area: string; problem: string; emergency: boolean; created_at: string }
interface DemoFile { kind: string; name: string; size: number; created_at: string }
interface PhoneDemo {
  id: number; token: string; business: string; city: string; prospectName: string; ownerName: string; number: string; daysText: string; hoursText: string;
  timeZone: string; alertEmail: string; alertWhatsapp: boolean; assistantId: string; setupError: string; setUpAt: string; samplesOn: boolean;
  samplePending: string; sampleTries: number; sampleError: string; hoursSentence: string; openNow: boolean; nowText: string; publicPath: string;
  calls: DemoCall[]; bookings: Booking[]; files: DemoFile[];
}
interface Offer { number: string; city: string; monthly: string; upfront: string; currency: string }

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LABEL_STYLE: Record<string, string> = {
  hot: 'bg-[#c0392b]/20 text-[#ff8a7a] border-[#c0392b]/50',
  warm: 'bg-[#c9a13b]/15 text-[#e8c66a] border-[#c9a13b]/50',
  cold: 'bg-white/[0.04] text-[#b3ae9f] border-[#4d4a40]',
};
const SAMPLE_NAMES: Record<string, string> = { sample_emergency: 'Emergency sample call', sample_routine: 'Routine sample call' };
const pretty = (n: string) => (/^\+1\d{10}$/.test(n) ? `+1 (${n.slice(2, 5)}) ${n.slice(5, 8)}-${n.slice(8)}` : n);

/**
 * Phone demos: a prospect's business with its own phone number, answered after hours by an agent made for it.
 * Calls are kept with their recording, summary and hot/warm/cold label; two sample calls are made by themselves.
 */
export default function PhoneDemos() {
  const [items, setItems] = useState<PhoneDemo[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await phoneDemoApi.list();
      setItems(r.data.data.items);
      setError('');
    } catch (err) {
      setError(apiMessage(err, 'Could not load the phone demos.'));
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div className="mb-8">
      <h2 className="text-[18px] font-semibold mb-1 flex items-center gap-2"><Phone className="w-5 h-5" /> Phone demos</h2>
      <p className="text-[16px] text-[#b3ae9f] mb-3">
        A business gets its own phone number. Greatodeal AI answers it after hours as that business: it handles emergencies, books visits and never gives prices.
        Every call is kept here with its recording, a summary and a label: hot, warm or cold.
      </p>
      {error && <div className={`${errorBox} mb-3`}>{error}</div>}
      {!items && !error && <p className="flex items-center gap-2 text-[#b3ae9f]"><Loader2 className="w-4 h-4 animate-spin" /> Loading</p>}
      {items?.map((d) => <DemoCard key={d.id} d={d} reload={load} />)}
    </div>
  );
}

function DemoCard({ d, reload }: { d: PhoneDemo; reload: () => Promise<void> }) {
  const [f, setF] = useState({ business: d.business, city: d.city, ownerName: d.ownerName, hours: d.hoursText, timeZone: d.timeZone, alertEmail: d.alertEmail, number: d.number });
  const [days, setDays] = useState<number[]>(d.daysText.split(',').map(Number));
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [area, setArea] = useState('713');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [audio, setAudio] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<number | null>(null);

  const run = async (what: string, work: () => Promise<unknown>, done: string) => {
    setBusy(what);
    setError('');
    setNote('');
    try {
      await work();
      setNote(done);
      await reload();
    } catch (err) {
      setError(apiMessage(err, 'That did not work.'));
    } finally {
      setBusy('');
    }
  };
  const spin = (what: string) => busy === what && <Loader2 className="w-4 h-4 animate-spin" />;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const play = async (key: string, get: () => Promise<{ data: Blob }>) => {
    if (audio[key]) return;
    try {
      const r = await get();
      setAudio((a) => ({ ...a, [key]: URL.createObjectURL(r.data) }));
    } catch (err) {
      setError(apiMessage(err, 'Could not load the recording.'));
    }
  };

  const publicLink = typeof window !== 'undefined' ? `${window.location.origin}${d.publicPath}` : d.publicPath;
  const ready = !!d.number && !!d.assistantId && !d.setupError;
  const samples = ['sample_emergency', 'sample_routine'];

  return (
    <div className={`${panel} p-4 mb-4`}>
      <div className="flex flex-wrap items-start gap-3 mb-3">
        <div className="flex-1 min-w-[260px]">
          <p className="text-[18px] font-semibold">{d.business}</p>
          <p className="text-[15px] text-[#b3ae9f]">{d.city}{d.prospectName ? ` · for ${d.prospectName}` : ''}</p>
          <p className="text-[16px] mt-1">Open {d.hoursSentence}. Now there: {d.nowText} ({d.openNow ? 'open' : 'closed'}).</p>
        </div>
        <div className="text-right">
          <p className="text-[22px] font-semibold tracking-wide">{d.number ? pretty(d.number) : 'No number yet'}</p>
          <p className={`text-[15px] ${ready ? 'text-[#8fd18c]' : 'text-[#e0b84a]'}`}>
            {ready ? 'Answering calls' : d.setupError ? `Not answering: ${d.setupError}` : d.number ? 'Being set up (about a minute)' : 'Pick a number below'}
          </p>
        </div>
      </div>

      {error && <div className={`${errorBox} mb-3`}>{error}</div>}
      {note && <p className="mb-3 text-[16px] text-[#8fd18c]">{note}</p>}

      {!d.number && (
        <div className={`${noteBox} mb-3`}>
          <p className="mb-2">Step 1: pick a local number. It shows what it costs a month. Buying it charges the voice line account.</p>
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${input} max-w-[180px]`} value={area} onChange={(e) => setArea(e.target.value)}>
              <option value="713">713 (Houston)</option>
              <option value="832">832 (Houston)</option>
              <option value="281">281 (Houston)</option>
              <option value="346">346 (Houston)</option>
              <option value="">Any Houston number</option>
            </select>
            <button className={plainButton} disabled={!!busy} onClick={() => run('search', async () => { const r = await phoneDemoApi.numbers(area); setOffers(r.data.data.items); }, '')}>
              {spin('search')} Find numbers
            </button>
          </div>
          {offers && offers.length === 0 && <p className="mt-2">No free number with that area code. Try another one.</p>}
          {offers && offers.length > 0 && (
            <div className="mt-3 space-y-2">
              {offers.map((o) => (
                <div key={o.number} className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold w-[170px]">{pretty(o.number)}</span>
                  <span className="text-[#b3ae9f] w-[140px]">{o.city}</span>
                  <span className="w-[200px]">{o.monthly ? `${o.currency} ${o.monthly} a month` : 'price not shown'}{o.upfront && Number(o.upfront) > 0 ? `, ${o.upfront} once` : ''}</span>
                  <button className={primaryButton} disabled={!!busy}
                    onClick={() => { if (window.confirm(`Buy ${pretty(o.number)} for ${o.currency} ${o.monthly || '?'} a month? It is charged to the voice line account.`)) run('buy', () => phoneDemoApi.buy(d.id, o.number), 'Bought. The agent now answers it; the two sample calls start by themselves in a few minutes.'); }}>
                    {spin('buy')} Buy this number
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-3">
        <button className={plainButton} onClick={() => setEditing(!editing)}>{editing ? 'Close' : 'Change name, hours, alerts'}</button>
        <button className={plainButton} disabled={!!busy} onClick={() => run('setup', () => phoneDemoApi.setup(d.id), 'The agent is updated.')}>{spin('setup')} Update the agent</button>
        <button className={plainButton} onClick={() => { navigator.clipboard.writeText(publicLink); setNote('The prospect\'s page link is copied.'); }}><Copy className="w-4 h-4" /> Copy the prospect's page link</button>
        <a className={plainButton} href={d.publicPath} target="_blank" rel="noreferrer">Open the prospect's page</a>
      </div>

      {editing && (
        <div className="grid sm:grid-cols-2 gap-3 mb-4">
          <div><label className={label}>Business name</label><input className={input} value={f.business} onChange={set('business')} /></div>
          <div><label className={label}>City</label><input className={input} value={f.city} onChange={set('city')} /></div>
          <div>
            <label className={label}>Open days</label>
            <div className="flex flex-wrap gap-1.5">
              {DAY_NAMES.map((n, i) => (
                <button key={n} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())}
                  className={`h-8 px-3 rounded-full border text-[15px] ${days.includes(i) ? 'bg-[#3d8547] border-[#3d8547] text-white' : 'border-[#4d4a40] text-[#b3ae9f]'}`}>{n}</button>
              ))}
            </div>
          </div>
          <div><label className={label}>Opening hours (24-hour)</label><input className={input} value={f.hours} onChange={set('hours')} placeholder="08:00-18:00" /></div>
          <div><label className={label}>Time zone</label><input className={input} value={f.timeZone} onChange={set('timeZone')} placeholder="America/Chicago" /></div>
          <div><label className={label}>Who calls back ("the owner", or a name)</label><input className={input} value={f.ownerName} onChange={set('ownerName')} /></div>
          <div><label className={label}>Alerts and bookings go to (empty: our main mailbox)</label><input className={input} value={f.alertEmail} onChange={set('alertEmail')} placeholder="owner@example.com" /></div>
          <div><label className={label}>Phone number (only if bought elsewhere)</label><input className={input} value={f.number} onChange={set('number')} placeholder="+17135550100" /></div>
          <div className="sm:col-span-2">
            <button className={primaryButton} disabled={!!busy || !days.length}
              onClick={() => run('save', () => phoneDemoApi.save(d.id, { ...f, days: days.join(',') }), 'Saved. The agent is updated by itself within a minute.')}>
              {spin('save')} Save
            </button>
          </div>
        </div>
      )}

      <p className="text-[16px] font-semibold mb-2">Sample calls (MP3)</p>
      <div className="space-y-2 mb-4">
        {samples.map((kind) => {
          const file = d.files.find((x) => x.kind === kind);
          return (
            <div key={kind} className="flex flex-wrap items-center gap-3">
              <span className="w-[220px]">{SAMPLE_NAMES[kind]}</span>
              {file ? (
                <>
                  {audio[kind] ? <audio controls src={audio[kind]} className="h-9" /> : (
                    <button className={plainButton} onClick={() => play(kind, () => phoneDemoApi.file(d.id, kind))}><Play className="w-4 h-4" /> Listen</button>
                  )}
                  <button className={plainButton} onClick={async () => {
                    const r = await phoneDemoApi.file(d.id, kind);
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(r.data);
                    a.download = file.name;
                    a.click();
                  }}><Download className="w-4 h-4" /> Download</button>
                  <span className="text-[14px] text-[#b3ae9f]">{Math.round(file.size / 1024)} KB · {when(file.created_at)}</span>
                </>
              ) : (
                <span className="text-[#b3ae9f] text-[15px]">
                  {d.samplePending === kind.replace('sample_', '') ? 'Being made now (a few minutes)' : ready ? (d.samplesOn ? `Waiting its turn${d.sampleTries ? ` (try ${d.sampleTries} of 6)` : ''}` : 'Sample calls are off') : 'Made once the number answers'}
                </span>
              )}
            </div>
          );
        })}
        {d.sampleError && <p className="text-[15px] text-[#e0b84a]">The last sample call could not start: {d.sampleError} It is tried again by itself in a few minutes.</p>}
        <button className={plainButton} disabled={!!busy || !ready} onClick={() => { if (window.confirm('Make both sample calls again? The current MP3s are replaced.')) run('redo', () => phoneDemoApi.redoSamples(d.id), 'The sample calls are made again in the next few minutes.'); }}>
          {spin('redo')} Make the sample calls again
        </button>
      </div>

      <p className="text-[16px] font-semibold mb-2">Calls ({d.calls.length})</p>
      {d.calls.length === 0 && <p className="text-[15px] text-[#b3ae9f] mb-3">No calls yet.</p>}
      <div className="space-y-2 mb-4">
        {d.calls.map((c) => (
          <div key={c.id} className="border border-[#3a372f] rounded-xl p-3">
            <div className="flex flex-wrap items-center gap-2 text-[15px]">
              {c.label && <span className={`px-2 py-0.5 rounded-full border text-[14px] font-semibold uppercase ${LABEL_STYLE[c.label] || ''}`}>{c.label}</span>}
              {c.emergency && <span className="px-2 py-0.5 rounded-full border border-[#c0392b]/50 text-[#ff8a7a] text-[14px]">Emergency{c.alerted_at ? ', owner alerted' : ''}</span>}
              {c.sample && <span className="px-2 py-0.5 rounded-full border border-[#4d4a40] text-[#b3ae9f] text-[14px]">Sample call</span>}
              <span>{pretty(c.from_number) || 'Unknown number'}</span>
              <span className="text-[#b3ae9f]">{when(c.started_at)}{c.duration_sec ? ` · ${Math.floor(c.duration_sec / 60)}:${String(c.duration_sec % 60).padStart(2, '0')}` : ''}</span>
              {c.status === 'calling' && <span className="text-[#e0b84a]">On the line or being read</span>}
            </div>
            {c.summary && <p className="text-[16px] mt-1.5">{c.summary}</p>}
            {c.booked && <p className="text-[15px] mt-1 text-[#8fd18c]">Booked: {c.booked}</p>}
            <div className="flex flex-wrap gap-2 mt-2">
              {c.has_recording && (audio[`c${c.id}`] ? <audio controls src={audio[`c${c.id}`]} className="h-9" /> : (
                <button className={plainButton} onClick={() => play(`c${c.id}`, () => phoneDemoApi.recording(c.id))}><Play className="w-4 h-4" /> Recording</button>
              ))}
              {c.transcript && <button className={plainButton} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Hide the words' : 'What was said'}</button>}
            </div>
            {open === c.id && <pre className="mt-2 whitespace-pre-wrap text-[15px] text-[#e2ded2] font-sans">{c.transcript}</pre>}
          </div>
        ))}
      </div>

      <p className="text-[16px] font-semibold mb-2">Visits booked ({d.bookings.length})</p>
      {d.bookings.length === 0 && <p className="text-[15px] text-[#b3ae9f]">None yet.</p>}
      <div className="space-y-1.5">
        {d.bookings.map((b) => (
          <p key={b.id} className="text-[15px]">
            <span className="font-semibold">{b.slot_text}</span> · {b.name || 'no name'} · {b.phone} · {b.area}{b.problem ? ` · ${b.problem}` : ''}{b.emergency ? ' · EMERGENCY' : ''}
          </p>
        ))}
      </div>
    </div>
  );
}
