'use client';

import { useCallback, useEffect, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import CompanyCard from './CompanyCard';
import type { FinderSettings } from './EmailSettings';
import PreviewModal from './PreviewModal';
import { apiMessage, CompanyRow, Counts, COUNTRY_NAMES, input, Option, panel, plainButton, primaryButton, when } from './shared';

type SendMode = 'now' | 'at' | 'best';

const FILTERS = [
  { id: 'to_send', label: 'To send' },
  { id: 'ready', label: 'Ready to send' },
  { id: 'call_now', label: 'Good time to call now' },
  { id: 'email_now', label: 'Good time to email now' },
  { id: 'queued', label: 'Waiting to send' },
  { id: 'failed', label: 'Email failed' },
  { id: 'whatsapp_only', label: 'WhatsApp or call only (no email)' },
  { id: 'whatsapp_sent', label: 'WhatsApp sent' },
  { id: 'no_contact', label: 'No contact found' },
  { id: 'put_aside', label: 'Put aside' },
];
const PAGE_SIZES = [50, 100, 250, 500];

interface Props {
  types: Option[];
  settings: FinderSettings | null;
  counts: Counts | null;
  refreshKey: number;
  onChanged: () => void;
}

/** Companies that were not emailed yet: the batch sender, the numbers, the filters and one card per company. */
export default function Companies({ types, settings, counts, refreshKey, onChanged }: Props) {
  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState('to_send');
  const [country, setCountry] = useState('');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<SendMode>('best');
  const [sendAt, setSendAt] = useState('');
  const [followUp, setFollowUp] = useState(true);
  const [batch, setBatch] = useState(50);
  const [acting, setActing] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [previewOf, setPreviewOf] = useState<CompanyRow | null>(null);

  const [handSite, setHandSite] = useState('');
  const [handCountry, setHandCountry] = useState('');
  const [handEmail, setHandEmail] = useState('');

  const loadRows = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setListError('');
    try {
      const res = await companyFinderApi.list({ desk: 1, filter, country, q: appliedQuery, page, pageSize });
      setRows(res.data.data.rows);
      setTotal(res.data.data.total);
    } catch (err) {
      setListError(apiMessage(err, 'Could not load the companies.'));
    } finally {
      setLoading(false);
    }
  }, [filter, country, appliedQuery, page, pageSize]);

  useEffect(() => { loadRows(); setTicked(new Set()); }, [loadRows]);
  // A finished search, or something changed above: load again quietly.
  useEffect(() => { if (refreshKey > 0) loadRows(true); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [refreshKey]);

  // While websites are being read or emails are going out, refresh now and then.
  const busyInBackground = !!counts && (counts.reading > 0 || counts.queued > 0);
  useEffect(() => {
    if (!busyInBackground) return;
    const timer = setInterval(() => loadRows(true), 30000);
    return () => clearInterval(timer);
  }, [busyInBackground, loadRows]);

  const act = async (work: () => Promise<string>) => {
    setActing(true);
    setNote('');
    setError('');
    try {
      setNote(await work());
      setTicked(new Set());
      await loadRows(true);
      onChanged();
    } catch (err) {
      setError(apiMessage(err, 'That did not work.'));
    } finally {
      setActing(false);
    }
  };

  const queuedText = (data: { queued: number; skipped: Record<string, number> }) => {
    const skipped = Object.entries(data.skipped || {}).map(([reason, n]) => `${n}: ${reason}`).join(' ');
    return `${data.queued} put in the queue.${skipped ? ` Skipped ${skipped}` : ''}`;
  };

  const send = (ids: string[]) => {
    if (ids.length === 0) return;
    if (mode === 'at' && !sendAt) { setError('Pick a day and time.'); return; }
    const whenText = mode === 'now' ? 'as soon as possible' : mode === 'at' ? `on ${when(new Date(sendAt).toISOString())}` : "at each company's best time";
    if (!window.confirm(`Send the email to ${ids.length} ${ids.length === 1 ? 'company' : 'companies'} ${whenText}? Each company gets it once only.`)) return;
    act(async () => queuedText((await companyFinderApi.send({ ids, mode, at: mode === 'at' ? new Date(sendAt).toISOString() : undefined, followUp })).data.data));
  };

  const sendNext = () => {
    if (!window.confirm(`Put the next ${batch} ready companies in the queue? Each one is emailed once, at its own best time.`)) return;
    act(async () => queuedText((await companyFinderApi.sendNext(batch, followUp)).data.data));
  };

  const remove = (list: CompanyRow[]) => {
    if (!window.confirm(`Remove ${list.length} ${list.length === 1 ? 'company' : 'companies'}? Companies that were emailed or unsubscribed are always kept.`)) return;
    act(async () => {
      const results = await Promise.allSettled(list.map(r => companyFinderApi.remove(r.id)));
      const done = results.filter(r => r.status === 'fulfilled').length;
      return `${done} removed.${done < list.length ? ` ${list.length - done} kept (waiting to send, emailed or unsubscribed).` : ''}`;
    });
  };

  const addByHand = () => act(async () => {
    await companyFinderApi.addByHand({ website: handSite.trim(), country: handCountry.trim(), email: handEmail.trim(), name: '' });
    setHandSite('');
    setHandEmail('');
    return 'Added. Its website is read in the next few minutes.';
  });

  const clearAll = () => {
    if (!window.confirm('Remove every company that was never emailed? Emailed and unsubscribed companies always stay, so nobody gets a first email twice.')) return;
    act(async () => `${(await companyFinderApi.clearNotEmailed()).data.data.removed} removed.`);
  };

  const pick = (id: string) => { setFilter(id); setPage(1); };
  const typeLabel = (id: string) => types.find(t => t.id === id)?.label || '';
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const sendable = rows.filter(r => r.email && !r.cannotEmail && (r.sendState === 'none' || r.sendState === 'failed'));
  const tickedRows = rows.filter(r => ticked.has(r.id));
  const toggle = (id: string) => setTicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const link = 'font-semibold text-[#8fd18c] hover:underline';
  const select = `${input} !w-auto`;

  return (
    <div>
      <details className={`${panel} mb-4`}>
        <summary className="px-4 py-3 text-[15px] font-semibold text-[#f6f4ee] cursor-pointer select-none">
          More tools <span className="font-normal text-[#b3ae9f]">(add a company by hand, clear the list)</span>
        </summary>
        <div className="px-4 pb-4 space-y-4">
          <div>
            <p className="text-[13px] font-medium text-[#e2ded2] mb-1.5">Add a company by hand</p>
            <div className="grid grid-cols-1 sm:grid-cols-[1.5fr_1fr_1.2fr_auto] gap-2">
              <input value={handSite} onChange={e => setHandSite(e.target.value)} placeholder="theircompany.com" className={input} />
              <input value={handCountry} onChange={e => setHandCountry(e.target.value)} list="hand-countries" placeholder="Country" className={input} />
              <datalist id="hand-countries">{COUNTRY_NAMES.map(n => <option key={n} value={n} />)}</datalist>
              <input value={handEmail} onChange={e => setHandEmail(e.target.value)} placeholder="Email (optional)" className={input} />
              <button onClick={addByHand} disabled={acting || handSite.trim().length < 4} className={`${primaryButton} !h-10 !px-4`}>Add</button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[13px] text-[#e2ded2]">
            <span>{counts ? `${counts.toSend + counts.putAside} companies were never emailed. ` : ''}Emailed companies always stay, so nobody gets a first email twice.</span>
            <button onClick={clearAll} disabled={acting} className={`${plainButton} !text-[#e0705f]`}>Clear companies not emailed</button>
          </div>
        </div>
      </details>

      <div className={`${panel} px-4 py-3.5 mb-4`}>
        <p className="text-[15px] font-semibold text-[#f6f4ee] mb-2">Send the next {batch} ready companies?</p>
        <div className="flex flex-wrap items-center gap-2.5">
          <select value={batch} onChange={e => setBatch(Number(e.target.value))} className={select}>
            {[25, 50, 100].map(n => <option key={n} value={n}>{n} at a time</option>)}
          </select>
          <button onClick={sendNext} disabled={acting || !counts || counts.ready === 0} className={primaryButton}>
            {acting && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Send the next {batch} automatically
          </button>
          <span className="text-[13px] text-[#b3ae9f]">Each one goes at its own best time, with your email words from Settings and keys.</span>
        </div>
      </div>

      {counts && (
        <p className={`${panel} px-4 py-3 mb-3 text-[13.5px] text-[#e2ded2] leading-relaxed`}>
          <span className="font-semibold text-[#f6f4ee]">All countries:</span>{' '}
          <button onClick={() => pick('to_send')} className={link}>{counts.toSend} to send</button> (<button onClick={() => pick('ready')} className="hover:underline">{counts.ready} ready</button>) ·{' '}
          <button onClick={() => pick('queued')} className={link}>{counts.queued} waiting</button> ·{' '}
          <span className="font-semibold text-[#8fd18c]">{counts.emailed} emailed</span> ·{' '}
          <button onClick={() => pick('failed')} className={link}>{counts.failed} failed</button> ·{' '}
          <button onClick={() => pick('put_aside')} className={link}>Put aside {counts.putAside}</button> ·{' '}
          {counts.noWebsite} no website, {counts.siteClosed} website does not open, {counts.noEmail} no email found, {counts.reading} still being read ·{' '}
          <button onClick={() => pick('whatsapp_only')} className={link}>{counts.whatsappOnly} WhatsApp or call only</button> (no email, but a phone)
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-2">
        <select value={filter} onChange={e => pick(e.target.value)} className={select}>
          {FILTERS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
        <select value={country} onChange={e => { setCountry(e.target.value); setPage(1); }} className={select}>
          <option value="">All countries</option>
          {(counts?.countries || []).map(c => <option key={c.country} value={c.country}>{c.country} ({c.n})</option>)}
        </select>
        <form onSubmit={e => { e.preventDefault(); setPage(1); setAppliedQuery(query.trim()); }} className="flex-1 min-w-[12rem]">
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search name, website, email, town (press Enter)" className={input} />
        </form>
        <span className="text-[13px] text-[#b3ae9f]">Show</span>
        <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }} className={select}>
          {PAGE_SIZES.map(n => <option key={n} value={n}>{n} a page</option>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2.5 mb-3">
        <select value={mode} onChange={e => setMode(e.target.value as SendMode)} className={select}>
          <option value="best">At each company's best time</option>
          <option value="at">On a day and time I choose</option>
          <option value="now">As soon as possible</option>
        </select>
        {mode === 'at' && <input type="datetime-local" value={sendAt} onChange={e => setSendAt(e.target.value)} className={`${input} !w-auto`} />}
        <label className="flex items-center gap-2 text-[13px] text-[#e2ded2] cursor-pointer">
          <input type="checkbox" checked={followUp} onChange={e => setFollowUp(e.target.checked)} className="accent-[#3d8547]" />
          Follow up once after {settings?.followUpDays ?? 4} days if no reply
        </label>
        {tickedRows.length > 0 ? (
          <>
            <button onClick={() => send(tickedRows.map(r => r.id))} disabled={acting} className={primaryButton}>Send email to {tickedRows.length} ticked</button>
            <button onClick={() => act(async () => { await Promise.all(tickedRows.map(r => companyFinderApi.setPutAside(r.id, filter !== 'put_aside'))); return `${tickedRows.length} ${filter === 'put_aside' ? 'brought back' : 'put aside'}.`; })} disabled={acting} className={plainButton}>
              {filter === 'put_aside' ? 'Bring back' : 'Put aside'}
            </button>
            <button onClick={() => remove(tickedRows)} disabled={acting} className={`${plainButton} !text-[#e0705f]`}>Remove</button>
          </>
        ) : (
          <button onClick={() => send(sendable.map(r => r.id))} disabled={acting || sendable.length === 0} className={primaryButton}>Send email to all {sendable.length} shown</button>
        )}
      </div>

      {(note || error) && <p className={`text-[13.5px] mb-3 ${error ? 'text-[#e0705f]' : 'text-[#8fd18c]'}`}>{error || note}</p>}
      {listError && <p className="text-[13.5px] text-[#e0705f] mb-3">{listError}</p>}
      {loading && <div className="flex items-center justify-center py-16 text-[#b3ae9f] text-sm gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Loading</div>}
      {!loading && !listError && rows.length === 0 && (
        <p className={`${panel} p-10 text-center text-sm text-[#b3ae9f]`}>
          {filter === 'to_send' && !country && !appliedQuery ? 'No companies yet. Run a search above, or let autopilot find them.' : 'No companies match.'}
        </p>
      )}

      {!loading && (
        <div className="space-y-3">
          {rows.map(r => (
            <CompanyCard
              key={`${r.id}-${r.email}-${r.phone}-${r.whatsappSentAt || ''}`}
              row={r}
              typeLabel={typeLabel(r.businessType)}
              ticked={ticked.has(r.id)}
              busy={acting}
              onTick={() => toggle(r.id)}
              onSend={() => (r.sendState === 'queued'
                ? act(async () => `${(await companyFinderApi.cancelSend([r.id])).data.data.cancelled} taken out of the queue.`)
                : send([r.id]))}
              onPreview={() => setPreviewOf(r)}
              onPutAside={() => act(async () => { await companyFinderApi.setPutAside(r.id, !r.putAside); return r.putAside ? 'Brought back.' : 'Put aside.'; })}
              onDelete={() => remove([r])}
              onChanged={() => { loadRows(true); onChanged(); }}
            />
          ))}
        </div>
      )}

      {total > pageSize && (
        <div className="flex items-center justify-end gap-3 mt-4 text-sm text-[#b3ae9f]">
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className={`${plainButton} !px-2`} aria-label="Previous page"><ChevronLeft className="w-4 h-4" /></button>
          Page {page} of {totalPages} ({total} companies)
          <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className={`${plainButton} !px-2`} aria-label="Next page"><ChevronRight className="w-4 h-4" /></button>
        </div>
      )}

      {previewOf && <PreviewModal companyId={previewOf.id} companyName={previewOf.name} testAddress={settings?.testAddress || ''} onClose={() => setPreviewOf(null)} />}
    </div>
  );
}
