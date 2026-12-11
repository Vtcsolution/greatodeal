'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import {
  Search, Loader2, AlertTriangle, Check, Globe, Phone, MapPin, KeyRound, ChevronLeft, ChevronRight, X, Clock, Archive, ArchiveRestore,
  Eye, Send, Trash2, MessageCircle, Mail, RotateCcw,
} from 'lucide-react';
import type { FinderSettings } from './EmailSettings';
import PreviewModal from './PreviewModal';
import { apiMessage, chip, CompanyRow, COUNTRY_NAMES, errorBox, input, label, Option, panel, plainButton, primaryButton, siteLabel, siteLink, SourceOption, when } from './shared';

interface SourceRun { source: string; status: string; found: number; message: string }
interface SearchJob {
  id: string; status: 'running' | 'done' | 'failed'; step: string; sources: SourceRun[];
  found: number; added: number; merged: number; skippedChains: number; error: string;
}
type SendMode = 'now' | 'at' | 'best';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'has_email', label: 'Has email' },
  { id: 'ready', label: 'Ready to send' },
  { id: 'no_email', label: 'No email (call or WhatsApp)' },
  { id: 'queued', label: 'Waiting to send' },
  { id: 'failed', label: 'Failed' },
  { id: 'put_aside', label: 'Put aside' },
];

const RUN_LABEL: Record<string, string> = { waiting: 'Waiting', running: 'Searching', done: 'Done', busy: 'Busy', failed: 'Failed' };
const RUN_COLOR: Record<string, string> = { waiting: 'text-[#b3ae9f]', running: 'text-[#8fd18c]', done: 'text-[#8fd18c]', busy: 'text-amber-400', failed: 'text-red-400' };
const SOCIAL_LABEL: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', tiktok: 'TikTok', youtube: 'YouTube', x: 'X' };

function missing(row: CompanyRow): string {
  if (!row.signals) return '';
  const gaps = [
    !row.signals.liveChat && 'no live chat',
    !row.signals.booking && 'no online booking',
    !row.signals.whatsappButton && 'no WhatsApp button',
    !row.signals.contactForm && 'no contact form',
  ].filter(Boolean);
  return [row.signals.platform, ...gaps].filter(Boolean).join(', ');
}

function Status({ row }: { row: CompanyRow }) {
  if (row.sendState === 'sending') return <span className="text-[#8fd18c]">Sending now</span>;
  if (row.sendState === 'queued') {
    return (
      <span className="text-[#8fd18c]">
        Waiting to send{row.sendAt ? `: ${when(row.sendAt)}` : ''}
        <span className="block text-[#b3ae9f]">{row.sendMode === 'best' ? 'Best time' : row.sendMode === 'at' ? 'Chosen time' : 'As soon as possible'}{row.queuedBy === 'autopilot' ? ', by autopilot' : ''}</span>
      </span>
    );
  }
  if (row.sendState === 'failed') return <span className="text-red-400">Send failed: {row.sendError || 'unknown error'}</span>;
  if (row.unsubscribed) return <span className="text-amber-300">Unsubscribed</span>;
  if (row.siteStatus === 'pending') return <span className="text-[#b3ae9f] flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Reading website</span>;
  if (row.email) {
    if (row.cannotEmail) return <span className="text-amber-300">{row.cannotEmail}</span>;
    return <span className="text-[#8fd18c]">Ready to send{row.sendError ? <span className="block text-amber-300">{row.sendError}</span> : null}</span>;
  }
  if (row.siteStatus === 'unreachable') return <span className="text-[#b3ae9f]">Website did not answer. It will be tried again.</span>;
  if (row.siteStatus === 'blocked') return <span className="text-[#b3ae9f]">Website may not be read: {row.siteError}</span>;
  if (row.siteStatus === 'no_website') return <span className="text-[#b3ae9f]">No website. Call by hand.</span>;
  return <span className="text-[#b3ae9f]">No email found. Call or WhatsApp.</span>;
}

interface Props {
  types: Option[];
  sources: SourceOption[];
  settings: FinderSettings | null;
  runningSearchId: string | null;
  onOpenSetup: () => void;
}

/** Search by hand, and the list of companies that have not been emailed yet. */
export default function Companies({ types, sources, settings, runningSearchId, onOpenSetup }: Props) {
  const [businessType, setBusinessType] = useState('');
  const [country, setCountry] = useState('');
  const [town, setTown] = useState('');
  const [radiusKm, setRadiusKm] = useState('10');
  const [job, setJob] = useState<SearchJob | null>(null);
  const [formError, setFormError] = useState('');
  const [starting, setStarting] = useState(false);
  const [source, setSource] = useState('all');

  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ reading: 0, queued: 0, failed: 0 });
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loadingRows, setLoadingRows] = useState(true);
  const [listError, setListError] = useState('');

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<SendMode>('best');
  const [sendAt, setSendAt] = useState('');
  const [followUp, setFollowUp] = useState(true);
  const [acting, setActing] = useState(false);
  const [actionNote, setActionNote] = useState('');
  const [actionError, setActionError] = useState('');
  const [previewOf, setPreviewOf] = useState<CompanyRow | null>(null);

  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadRows = useCallback(async (quiet = false) => {
    if (!quiet) setLoadingRows(true);
    setListError('');
    try {
      const res = await companyFinderApi.list({ filter, q: appliedQuery, page, pageSize });
      setRows(res.data.data.rows);
      setTotal(res.data.data.total);
      setCounts(res.data.data.counts);
    } catch (err) {
      setListError(apiMessage(err, 'Could not load the companies.'));
    } finally {
      setLoadingRows(false);
    }
  }, [filter, appliedQuery, page, pageSize]);

  // A search runs in the background on the server; the page asks for progress
  // every 3 seconds until it is done.
  const poll = useCallback((id: string) => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
    const tick = async () => {
      try {
        const res = await companyFinderApi.getSearch(id);
        const next: SearchJob = res.data.data;
        setJob(next);
        if (next.status === 'running') pollTimer.current = setTimeout(tick, 3000);
        else loadRows(true);
      } catch {
        pollTimer.current = setTimeout(tick, 5000);
      }
    };
    tick();
  }, [loadRows]);

  useEffect(() => {
    if (runningSearchId) poll(runningSearchId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningSearchId]);

  useEffect(() => () => { if (pollTimer.current) clearTimeout(pollTimer.current); }, []);

  useEffect(() => { loadRows(); setTicked(new Set()); }, [loadRows]);

  // While websites are being read or emails are going out, refresh the list now and then.
  const busyInBackground = counts.reading > 0 || counts.queued > 0;
  useEffect(() => {
    if (!busyInBackground) return;
    const timer = setInterval(() => loadRows(true), 20000);
    return () => clearInterval(timer);
  }, [busyInBackground, loadRows]);

  const running = job?.status === 'running';

  const start = async () => {
    setFormError('');
    if (!businessType || !country.trim() || !town.trim()) {
      setFormError('Pick a business type, a country and a town.');
      return;
    }
    setStarting(true);
    try {
      const res = await companyFinderApi.startSearch({ businessType, country: country.trim(), town: town.trim(), radiusKm: Number(radiusKm), source });
      setJob(null);
      poll(res.data.data.searchId);
    } catch (err) {
      setFormError(apiMessage(err, 'Could not start the search.'));
    } finally {
      setStarting(false);
    }
  };

  // Runs one action on the ticked rows (or one row), then reloads the list.
  const act = async (work: () => Promise<string>) => {
    setActing(true);
    setActionNote('');
    setActionError('');
    try {
      setActionNote(await work());
      setTicked(new Set());
      await loadRows(true);
    } catch (err) {
      setActionError(apiMessage(err, 'That did not work.'));
    } finally {
      setActing(false);
    }
  };

  const send = (ids: string[]) => {
    if (mode === 'at' && !sendAt) { setActionError('Pick a day and time.'); return; }
    const whenText = mode === 'now' ? 'now' : mode === 'at' ? `on ${when(new Date(sendAt).toISOString())}` : 'at the best time (Tuesday to Thursday, 9 am to noon, their time)';
    if (!window.confirm(`Send the email to ${ids.length} ${ids.length === 1 ? 'company' : 'companies'} ${whenText}? Each company gets it once only.`)) return;
    act(async () => {
      const res = await companyFinderApi.send({ ids, mode, at: mode === 'at' ? new Date(sendAt).toISOString() : undefined, followUp });
      const { queued, skipped } = res.data.data as { queued: number; skipped: Record<string, number> };
      const skippedText = Object.entries(skipped).map(([reason, n]) => `${n}: ${reason}`).join(' ');
      return `${queued} put in the queue.${skippedText ? ` Skipped ${skippedText}` : ''}`;
    });
  };

  const cancelSend = (ids: string[]) => act(async () => {
    const res = await companyFinderApi.cancelSend(ids);
    return `${res.data.data.cancelled} taken out of the queue.`;
  });

  const putAside = (list: CompanyRow[], aside: boolean) => act(async () => {
    await Promise.all(list.map(r => companyFinderApi.setPutAside(r.id, aside)));
    return aside ? `${list.length} put aside.` : `${list.length} brought back.`;
  });

  const remove = (list: CompanyRow[]) => {
    if (!window.confirm(`Delete ${list.length} ${list.length === 1 ? 'company' : 'companies'}? Companies that were emailed or unsubscribed are kept.`)) return;
    act(async () => {
      const results = await Promise.allSettled(list.map(r => companyFinderApi.remove(r.id)));
      const done = results.filter(r => r.status === 'fulfilled').length;
      return `${done} deleted.${done < list.length ? ` ${list.length - done} kept (waiting to send, emailed or unsubscribed).` : ''}`;
    });
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const typeLabel = (id: string) => types.find(t => t.id === id)?.label || id;
  const readySources = sources.filter(s => s.ready);
  const tickedRows = rows.filter(r => ticked.has(r.id));
  const allTicked = rows.length > 0 && tickedRows.length === rows.length;
  const toggle = (id: string) => setTicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <div>
      {/* Search form */}
      <div className={`${panel} p-4 sm:p-5 mb-4`}>
        <h2 className="text-xl font-medium text-[#f6f4ee] mb-3">Find companies</h2>
        <div className="flex flex-wrap gap-2 mb-5">
          <button onClick={() => setSource('all')} className={chip(source === 'all')}>All sources (best)</button>
          {sources.map(s => s.ready ? (
            <button key={s.id} onClick={() => setSource(s.id)} className={chip(source === s.id)}>{s.label} ({s.note.toLowerCase()})</button>
          ) : (
            <button key={s.id} onClick={onOpenSetup} className={`${chip(false)} border-dashed`}><KeyRound className="w-3.5 h-3.5" /> {s.label}: add a key</button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.3fr_1.3fr_1fr_0.7fr_auto] gap-3 items-end">
          <div>
            <label className={label}>Business type</label>
            <select value={businessType} onChange={e => setBusinessType(e.target.value)} className={input}>
              <option value="">Choose a type</option>
              {types.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className={label}>Country</label>
            <input value={country} onChange={e => setCountry(e.target.value)} list="finder-countries" placeholder="United Kingdom" className={input} />
            <datalist id="finder-countries">
              {COUNTRY_NAMES.map(n => <option key={n} value={n} />)}
            </datalist>
          </div>
          <div>
            <label className={label}>Town</label>
            <input value={town} onChange={e => setTown(e.target.value)} placeholder="Leeds" className={input} />
          </div>
          <div>
            <label className={label}>Distance (km)</label>
            <input type="number" min={1} max={50} value={radiusKm} onChange={e => setRadiusKm(e.target.value)} className={input} />
          </div>
          <button onClick={start} disabled={running || starting || readySources.length === 0} className={`${primaryButton} !h-10 !px-4`}>
            {running || starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Find companies
          </button>
        </div>
      </div>

      {formError && <div className={`${errorBox} mb-4`}><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>{formError}</span></div>}

      {/* Progress */}
      {job && (
        <div className={`rounded-[20px] border p-4 sm:p-5 mb-4 ${job.status === 'failed' ? 'bg-amber-500/[0.06] border-amber-500/20' : 'bg-[#201f1a] border-[#3a372f]'}`}>
          <div className="flex items-center gap-3 mb-4">
            {job.status === 'running' && <Loader2 className="w-5 h-5 animate-spin text-[#8fd18c]" />}
            {job.status === 'done' && <Check className="w-5 h-5 text-[#8fd18c]" />}
            {job.status === 'failed' && <Clock className="w-5 h-5 text-amber-400" />}
            <div>
              <p className="text-sm font-semibold text-[#f6f4ee]">
                {job.status === 'running' ? job.step : job.status === 'done' ? 'Search finished' : 'Search did not finish'}
              </p>
              {job.status === 'running' && <p className="text-xs text-[#b3ae9f]">This can take a minute or two. You can leave this page; the search keeps running.</p>}
              {job.status === 'failed' && <p className="text-sm text-amber-200/90 mt-0.5">{job.error}</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {job.sources.map(s => (
              <span key={s.source} className="text-[#e2ded2]">
                {sources.find(o => o.id === s.source)?.label || s.source}:{' '}
                <span className={RUN_COLOR[s.status] || 'text-[#b3ae9f]'}>{RUN_LABEL[s.status] || s.status}</span>
                {s.status === 'done' && <span className="text-[#b3ae9f]"> ({s.found} found)</span>}
                {s.message && <span className="text-[#b3ae9f]"> - {s.message}</span>}
              </span>
            ))}
          </div>
          {job.status === 'done' && (
            <p className="text-sm text-[#e2ded2] mt-4">
              {job.added} new {job.added === 1 ? 'company' : 'companies'} added. {job.merged} already saved or found twice (merged). {job.skippedChains} chains skipped. Their websites are now read in the background.
            </p>
          )}
        </div>
      )}

      {/* To send list */}
      <div className={`${panel} overflow-hidden`}>
        <div className="p-4 sm:p-6 border-b border-[#3a372f]">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-lg font-semibold text-[#f6f4ee]">To send <span className="text-[#b3ae9f] text-sm font-normal">({total})</span></h2>
              <p className="text-xs text-[#b3ae9f] mt-0.5">
                {counts.reading > 0 ? `${counts.reading} websites still being read. ` : ''}
                {counts.queued > 0 ? `${counts.queued} waiting to send. ` : ''}
                {counts.failed > 0 ? `${counts.failed} failed. ` : ''}
                Once a company is emailed it moves to the Emailed tab for good.
              </p>
            </div>
            <form onSubmit={e => { e.preventDefault(); setPage(1); setAppliedQuery(query.trim()); }} className="flex gap-2 w-full lg:w-96">
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name, domain or email" className={input} />
              <button type="submit" className={`${plainButton} !h-10 !px-3.5`} aria-label="Search"><Search className="w-4 h-4" /></button>
            </form>
          </div>
          <div className="flex flex-wrap gap-2">
            {FILTERS.map(f => (
              <button key={f.id} onClick={() => { setFilter(f.id); setPage(1); }} className={chip(filter === f.id)}>{f.label}</button>
            ))}
          </div>
        </div>

        {/* Actions for ticked rows */}
        {tickedRows.length > 0 && (
          <div className="p-4 sm:px-6 bg-[#3d8547]/10 border-b border-[#3a372f] space-y-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm text-[#e2ded2]">
              <span className="font-semibold text-[#f6f4ee]">{tickedRows.length} ticked</span>
              <span className="flex flex-wrap items-center gap-2">
                Send:
                {([['best', 'Best time'], ['now', 'Now'], ['at', 'Day and time']] as Array<[SendMode, string]>).map(([id, text]) => (
                  <button key={id} onClick={() => setMode(id)} className={chip(mode === id)}>{text}</button>
                ))}
                {mode === 'at' && (
                  <input type="datetime-local" value={sendAt} onChange={e => setSendAt(e.target.value)} className="px-3 py-1.5 bg-[#141410] border border-[#3a372f] rounded-lg text-xs text-[#f6f4ee] [color-scheme:dark]" />
                )}
              </span>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={followUp} onChange={e => setFollowUp(e.target.checked)} className="accent-[#3d8547]" />
                One follow-up after {settings?.followUpDays ?? 4} days if there is no reply
              </label>
            </div>
            {mode === 'best' && <p className="text-xs text-[#b3ae9f]">Best time is Tuesday to Thursday, 9 am to noon, in the company's own time zone.</p>}
            <div className="flex flex-wrap gap-2">
              <button onClick={() => send(tickedRows.map(r => r.id))} disabled={acting} className={primaryButton}>
                {acting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send email
              </button>
              <button onClick={() => cancelSend(tickedRows.map(r => r.id))} disabled={acting} className={plainButton}><X className="w-4 h-4" /> Cancel send</button>
              <button onClick={() => putAside(tickedRows, filter !== 'put_aside')} disabled={acting} className={plainButton}>
                {filter === 'put_aside' ? <><ArchiveRestore className="w-4 h-4" /> Bring back</> : <><Archive className="w-4 h-4" /> Put aside</>}
              </button>
              <button onClick={() => remove(tickedRows)} disabled={acting} className={plainButton}><Trash2 className="w-4 h-4" /> Delete</button>
            </div>
          </div>
        )}
        {(actionNote || actionError) && (
          <p className={`px-4 sm:px-6 py-3 text-sm border-b border-[#3a372f] ${actionError ? 'text-red-300' : 'text-[#e2ded2]'}`}>{actionError || actionNote}</p>
        )}

        {listError && <p className="p-6 text-sm text-red-300">{listError}</p>}
        {loadingRows && <div className="flex items-center justify-center py-16 text-[#b3ae9f] text-sm gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Loading</div>}
        {!loadingRows && !listError && rows.length === 0 && (
          <p className="p-10 text-center text-sm text-[#b3ae9f]">{total === 0 && filter === 'all' && !appliedQuery ? 'No companies yet. Run a search above, or let autopilot find them.' : 'No companies match.'}</p>
        )}

        {!loadingRows && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-[#b3ae9f] border-b border-[#3a372f]">
                  <th className="pl-4 sm:pl-6 py-3 w-8">
                    <input type="checkbox" checked={allTicked} onChange={() => setTicked(allTicked ? new Set() : new Set(rows.map(r => r.id)))} className="accent-[#3d8547]" aria-label="Tick all on this page" />
                  </th>
                  <th className="px-4 py-3 font-medium">Company</th>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="px-4 py-3 font-medium">Website shows</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const socials = Object.entries(r.socials || {}).filter(([, url]) => url);
                  return (
                    <tr key={r.id} className="border-b border-[#3a372f]/60 hover:bg-white/[0.02]">
                      <td className="pl-4 sm:pl-6 py-3 align-top">
                        <input type="checkbox" checked={ticked.has(r.id)} onChange={() => toggle(r.id)} className="accent-[#3d8547]" aria-label={`Tick ${r.name}`} />
                      </td>
                      <td className="px-4 py-3 align-top">
                        <p className="font-medium text-[#f6f4ee]">{r.name}</p>
                        <p className="text-xs text-[#b3ae9f]">{typeLabel(r.businessType)}</p>
                        <p className="text-xs text-[#b3ae9f] flex items-start gap-1 mt-1"><MapPin className="w-3 h-3 mt-0.5 shrink-0" />{r.address || [r.town, r.country].filter(Boolean).join(', ')}</p>
                      </td>
                      <td className="px-4 py-3 align-top text-[#e2ded2] space-y-1">
                        {r.email && <span className="flex items-center gap-1.5 text-[#f6f4ee] break-all"><Mail className="w-3.5 h-3.5 shrink-0 text-[#8c8779]" />{r.email}</span>}
                        {r.website && (
                          <a href={siteLink(r.website)} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1.5 text-[#8fd18c] hover:underline break-all">
                            <Globe className="w-3.5 h-3.5 shrink-0" />{siteLabel(r.website)}
                          </a>
                        )}
                        {r.phone && <a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`} className="flex items-center gap-1.5 hover:text-[#f6f4ee]"><Phone className="w-3.5 h-3.5 shrink-0 text-[#8c8779]" />{r.phone}</a>}
                        {r.whatsapp && (
                          <a href={`https://wa.me/${r.whatsapp}`} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1.5 hover:text-[#f6f4ee]">
                            <MessageCircle className="w-3.5 h-3.5 shrink-0 text-[#8c8779]" />WhatsApp {r.whatsapp}
                          </a>
                        )}
                        {!r.website && !r.phone && !r.email && <span className="text-[#8c8779]">No contact details</span>}
                      </td>
                      <td className="px-4 py-3 align-top text-xs text-[#b3ae9f] max-w-[220px]">
                        {missing(r) || <span className="text-[#8c8779]">{r.siteStatus === 'read' ? 'Nothing noted' : ''}</span>}
                        {socials.length > 0 && (
                          <span className="block mt-1">
                            {socials.map(([key, url], i) => (
                              <span key={key}>{i > 0 && ', '}<a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-[#e2ded2] hover:text-[#f6f4ee] underline">{SOCIAL_LABEL[key] || key}</a></span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-xs max-w-[240px]"><Status row={r} /></td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-col items-end gap-1.5 text-xs text-[#b3ae9f] whitespace-nowrap">
                          {r.email && <button onClick={() => setPreviewOf(r)} className="inline-flex items-center gap-1.5 hover:text-[#f6f4ee]"><Eye className="w-3.5 h-3.5" /> Preview</button>}
                          {r.sendState === 'failed' && <button onClick={() => send([r.id])} disabled={acting} className="inline-flex items-center gap-1.5 text-[#8fd18c] hover:underline"><RotateCcw className="w-3.5 h-3.5" /> Try again</button>}
                          <button onClick={() => putAside([r], !r.putAside)} disabled={acting} className="inline-flex items-center gap-1.5 hover:text-[#f6f4ee]">
                            {r.putAside ? <><ArchiveRestore className="w-3.5 h-3.5" /> Bring back</> : <><Archive className="w-3.5 h-3.5" /> Put aside</>}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 sm:px-6 border-t border-[#3a372f] text-sm text-[#b3ae9f]">
          <div className="flex items-center gap-2">
            Rows per page
            <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }} className="px-2 py-1.5 bg-[#141410] border border-[#3a372f] rounded-lg text-[#f6f4ee]">
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className="p-1.5 rounded-lg border border-[#3a372f] disabled:opacity-30 hover:text-[#f6f4ee]" aria-label="Previous page"><ChevronLeft className="w-4 h-4" /></button>
            Page {page} of {totalPages}
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="p-1.5 rounded-lg border border-[#3a372f] disabled:opacity-30 hover:text-[#f6f4ee]" aria-label="Next page"><ChevronRight className="w-4 h-4" /></button>
          </div>
        </div>
      </div>

      {previewOf && <PreviewModal companyId={previewOf.id} companyName={previewOf.name} testAddress={settings?.testAddress || ''} onClose={() => setPreviewOf(null)} />}
    </div>
  );
}
