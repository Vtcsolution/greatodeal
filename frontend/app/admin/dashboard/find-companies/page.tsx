'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { countryCodes } from '@/lib/countryCodes';
import { Search, Loader2, AlertTriangle, Check, Globe, Phone, MapPin, KeyRound, ChevronLeft, ChevronRight, X, Clock, Archive, ArchiveRestore } from 'lucide-react';

interface Option { id: string; label: string }
interface SourceOption extends Option { needsKey: boolean; note: string; ready: boolean }
interface SourceRun { source: string; status: string; found: number; message: string }
interface SearchJob {
  _id: string; status: 'running' | 'done' | 'failed'; step: string; sources: SourceRun[];
  found: number; added: number; merged: number; skippedChains: number; error: string;
}
interface CompanyRow {
  _id: string; name: string; address: string; town: string; country: string; phone: string; website: string;
  email: string; businessType: string; siteStatus: string; putAside: boolean; sources: { source: string }[];
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'has_email', label: 'Has email' },
  { id: 'ready', label: 'Ready to send' },
  { id: 'no_email', label: 'No email (call or WhatsApp)' },
  { id: 'put_aside', label: 'Put aside' },
];

const RUN_LABEL: Record<string, string> = { waiting: 'Waiting', running: 'Searching', done: 'Done', busy: 'Busy', failed: 'Failed' };
const RUN_COLOR: Record<string, string> = { waiting: 'text-white/40', running: 'text-[#6EE7B7]', done: 'text-emerald-400', busy: 'text-amber-400', failed: 'text-red-400' };

const input = 'w-full px-4 py-3 bg-[#0D0D0D] border border-white/10 rounded-xl text-sm text-white placeholder-white/30 outline-none focus:border-[#6EE7B7]/40 focus:ring-2 focus:ring-[#6EE7B7]/20 transition-all';
const label = 'block text-xs font-medium text-white/50 mb-2';

export default function FindCompaniesPage() {
  const [types, setTypes] = useState<Option[]>([]);
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [businessType, setBusinessType] = useState('');
  const [country, setCountry] = useState('');
  const [town, setTown] = useState('');
  const [radiusKm, setRadiusKm] = useState('10');
  const [job, setJob] = useState<SearchJob | null>(null);
  const [formError, setFormError] = useState('');
  const [starting, setStarting] = useState(false);

  const [keyFor, setKeyFor] = useState<SourceOption | null>(null);
  const [keyValue, setKeyValue] = useState('');
  const [keyError, setKeyError] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loadingRows, setLoadingRows] = useState(true);
  const [listError, setListError] = useState('');

  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadOptions = useCallback(async () => {
    const res = await companyFinderApi.getOptions();
    setTypes(res.data.data.businessTypes);
    setSources(res.data.data.sources);
    return res.data.data.runningSearchId as string | null;
  }, []);

  const loadRows = useCallback(async () => {
    setLoadingRows(true);
    setListError('');
    try {
      const res = await companyFinderApi.list({ filter, q: appliedQuery, page, pageSize });
      setRows(res.data.data.rows);
      setTotal(res.data.data.total);
    } catch (err: any) {
      setListError(err?.response?.data?.message || 'Could not load the companies.');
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
        else loadRows();
      } catch {
        pollTimer.current = setTimeout(tick, 5000);
      }
    };
    tick();
  }, [loadRows]);

  useEffect(() => {
    loadOptions().then(runningId => { if (runningId) poll(runningId); }).catch(() => setFormError('Could not load the settings.'));
    return () => { if (pollTimer.current) clearTimeout(pollTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { loadRows(); }, [loadRows]);

  const running = job?.status === 'running';

  const start = async (source: string) => {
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
    } catch (err: any) {
      setFormError(err?.response?.data?.message || 'Could not start the search.');
    } finally {
      setStarting(false);
    }
  };

  const saveKey = async () => {
    if (!keyFor) return;
    setSavingKey(true);
    setKeyError('');
    try {
      await companyFinderApi.saveKey(keyFor.id, keyValue.trim());
      setKeyFor(null);
      setKeyValue('');
      await loadOptions();
    } catch (err: any) {
      setKeyError(err?.response?.data?.message || 'Could not save the key.');
    } finally {
      setSavingKey(false);
    }
  };

  const removeKey = async (source: SourceOption) => {
    await companyFinderApi.removeKey(source.id).catch(() => undefined);
    await loadOptions().catch(() => undefined);
  };

  const togglePutAside = async (row: CompanyRow) => {
    await companyFinderApi.setPutAside(row._id, !row.putAside).catch(() => undefined);
    loadRows();
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const typeLabel = (id: string) => types.find(t => t.id === id)?.label || id;
  const readySources = sources.filter(s => s.ready);

  return (
    <div className="max-w-7xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-white mb-1">Find companies</h1>
        <p className="text-sm text-white/50">Search for independent businesses by type and place. Each company is saved once; searching again never adds it twice.</p>
      </div>

      {/* Search form */}
      <div className="bg-[#161616] rounded-2xl border border-white/10 p-4 sm:p-6 mb-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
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
              {Array.from(new Set(countryCodes.map(c => c.name))).map(n => <option key={n} value={n} />)}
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
        </div>

        <label className={label}>Search with</label>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => start('all')}
            disabled={running || starting || readySources.length === 0}
            className="flex items-center gap-2 px-5 py-3 bg-gradient-to-r from-[#6EE7B7] to-[#3B82F6] text-[#0D0D0D] font-semibold text-sm rounded-xl hover:opacity-90 transition-all disabled:opacity-40"
          >
            {running || starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            All sources ({readySources.length})
          </button>
          {sources.map(s => s.ready ? (
            <button key={s.id} onClick={() => start(s.id)} disabled={running || starting}
              className="px-4 py-3 bg-white/[0.04] border border-white/10 text-white text-sm font-medium rounded-xl hover:border-[#6EE7B7]/40 transition-all disabled:opacity-40">
              {s.label}
            </button>
          ) : (
            <button key={s.id} onClick={() => { setKeyFor(s); setKeyValue(''); setKeyError(''); }}
              className="flex items-center gap-2 px-4 py-3 bg-transparent border border-dashed border-white/15 text-white/50 text-sm rounded-xl hover:border-[#6EE7B7]/40 hover:text-white transition-all">
              <KeyRound className="w-4 h-4" /> {s.label}: add a key
            </button>
          ))}
        </div>

        {/* Key settings */}
        <div className="mt-5 pt-5 border-t border-white/[0.06]">
          <p className={label}>Keys</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {sources.filter(s => s.needsKey).map(s => (
              <span key={s.id} className="flex items-center gap-2 text-white/60">
                {s.label} <span className="text-white/30">({s.note})</span>:
                {s.ready ? (
                  <>
                    <span className="flex items-center gap-1 text-emerald-400"><Check className="w-3.5 h-3.5" /> saved</span>
                    <button onClick={() => { setKeyFor(s); setKeyValue(''); setKeyError(''); }} className="text-white/40 hover:text-white underline">replace</button>
                    <button onClick={() => removeKey(s)} className="text-white/40 hover:text-red-400 underline">remove</button>
                  </>
                ) : (
                  <button onClick={() => { setKeyFor(s); setKeyValue(''); setKeyError(''); }} className="text-[#6EE7B7] hover:underline">add a key</button>
                )}
              </span>
            ))}
          </div>
          <p className="text-xs text-white/30 mt-2">Keys are stored encrypted and are never shown again after saving.</p>
        </div>

        {keyFor && (
          <div className="mt-4 p-4 bg-[#0D0D0D] border border-white/10 rounded-xl">
            <div className="flex items-center justify-between mb-3">
              <p className="text-sm font-medium text-white">{keyFor.label} key</p>
              <button onClick={() => setKeyFor(null)} className="text-white/40 hover:text-white" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input type="password" autoComplete="off" value={keyValue} onChange={e => setKeyValue(e.target.value)} placeholder="Paste the key here" className={input} />
              <button onClick={saveKey} disabled={savingKey || keyValue.trim().length < 8}
                className="px-5 py-3 bg-[#6EE7B7] text-[#0D0D0D] font-semibold text-sm rounded-xl hover:opacity-90 disabled:opacity-40 whitespace-nowrap">
                {savingKey ? 'Saving' : 'Save key'}
              </button>
            </div>
            {keyError && <p className="text-sm text-red-400 mt-2">{keyError}</p>}
          </div>
        )}
      </div>

      {formError && (
        <div className="flex items-start gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-sm text-red-300 mb-6">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>{formError}</span>
        </div>
      )}

      {/* Progress */}
      {job && (
        <div className={`rounded-2xl border p-4 sm:p-6 mb-6 ${job.status === 'failed' ? 'bg-amber-500/[0.06] border-amber-500/20' : 'bg-[#161616] border-white/10'}`}>
          <div className="flex items-center gap-3 mb-4">
            {job.status === 'running' && <Loader2 className="w-5 h-5 animate-spin text-[#6EE7B7]" />}
            {job.status === 'done' && <Check className="w-5 h-5 text-emerald-400" />}
            {job.status === 'failed' && <Clock className="w-5 h-5 text-amber-400" />}
            <div>
              <p className="text-sm font-semibold text-white">
                {job.status === 'running' ? job.step : job.status === 'done' ? 'Search finished' : 'Search did not finish'}
              </p>
              {job.status === 'running' && <p className="text-xs text-white/40">This can take a minute or two. You can leave this page; the search keeps running.</p>}
              {job.status === 'failed' && <p className="text-sm text-amber-200/90 mt-0.5">{job.error}</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {job.sources.map(s => (
              <span key={s.source} className="text-white/60">
                {sources.find(o => o.id === s.source)?.label || s.source}:{' '}
                <span className={RUN_COLOR[s.status] || 'text-white/40'}>{RUN_LABEL[s.status] || s.status}</span>
                {s.status === 'done' && <span className="text-white/40"> ({s.found} found)</span>}
                {s.message && <span className="text-white/40"> - {s.message}</span>}
              </span>
            ))}
          </div>
          {job.status === 'done' && (
            <p className="text-sm text-white/70 mt-4">
              {job.added} new {job.added === 1 ? 'company' : 'companies'} added. {job.merged} already saved or found twice (merged). {job.skippedChains} chains skipped.
            </p>
          )}
        </div>
      )}

      {/* To send list */}
      <div className="bg-[#161616] rounded-2xl border border-white/10 overflow-hidden">
        <div className="p-4 sm:p-6 border-b border-white/10">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-4">
            <h2 className="text-lg font-semibold text-white">To send <span className="text-white/40 text-sm font-normal">({total})</span></h2>
            <form onSubmit={e => { e.preventDefault(); setPage(1); setAppliedQuery(query.trim()); }} className="flex gap-2 w-full lg:w-96">
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name, domain or email" className={input} />
              <button type="submit" className="px-4 py-3 bg-white/[0.04] border border-white/10 rounded-xl text-white hover:border-[#6EE7B7]/40" aria-label="Search"><Search className="w-4 h-4" /></button>
            </form>
          </div>
          <div className="flex flex-wrap gap-2">
            {FILTERS.map(f => (
              <button key={f.id} onClick={() => { setFilter(f.id); setPage(1); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${filter === f.id ? 'bg-[#6EE7B7]/10 border-[#6EE7B7]/40 text-[#6EE7B7]' : 'bg-white/[0.03] border-white/10 text-white/60 hover:text-white'}`}>
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {listError && <p className="p-6 text-sm text-red-300">{listError}</p>}
        {loadingRows && <div className="flex items-center justify-center py-16 text-white/40 text-sm gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Loading</div>}
        {!loadingRows && !listError && rows.length === 0 && (
          <p className="p-10 text-center text-sm text-white/40">{total === 0 && filter === 'all' && !appliedQuery ? 'No companies yet. Run a search above.' : 'No companies match.'}</p>
        )}

        {!loadingRows && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-white/40 border-b border-white/10">
                  <th className="px-4 sm:px-6 py-3 font-medium">Company</th>
                  <th className="px-4 py-3 font-medium">Place</th>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="px-4 py-3 font-medium">Found by</th>
                  <th className="px-4 py-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r._id} className="border-b border-white/[0.05] hover:bg-white/[0.02]">
                    <td className="px-4 sm:px-6 py-3 align-top">
                      <p className="font-medium text-white">{r.name}</p>
                      <p className="text-xs text-white/40">{typeLabel(r.businessType)}</p>
                    </td>
                    <td className="px-4 py-3 align-top text-white/60">
                      <span className="flex items-start gap-1.5"><MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-white/30" />{r.address || [r.town, r.country].filter(Boolean).join(', ')}</span>
                    </td>
                    <td className="px-4 py-3 align-top text-white/60 space-y-1">
                      {r.website && (
                        <a href={/^https?:\/\//i.test(r.website) ? r.website : `https://${r.website}`} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1.5 text-[#6EE7B7] hover:underline break-all">
                          <Globe className="w-3.5 h-3.5 shrink-0" />{r.website.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')}
                        </a>
                      )}
                      {r.phone && <span className="flex items-center gap-1.5"><Phone className="w-3.5 h-3.5 shrink-0 text-white/30" />{r.phone}</span>}
                      {r.email && <span className="block text-white/80">{r.email}</span>}
                      {!r.website && !r.phone && <span className="text-white/30">No contact details</span>}
                    </td>
                    <td className="px-4 py-3 align-top text-xs text-white/40">{r.sources.map(s => sources.find(o => o.id === s.source)?.label || s.source).join(', ')}</td>
                    <td className="px-4 py-3 align-top text-right">
                      <button onClick={() => togglePutAside(r)} className="inline-flex items-center gap-1.5 text-xs text-white/40 hover:text-white whitespace-nowrap">
                        {r.putAside ? <><ArchiveRestore className="w-3.5 h-3.5" /> Bring back</> : <><Archive className="w-3.5 h-3.5" /> Put aside</>}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 sm:px-6 border-t border-white/10 text-sm text-white/50">
          <div className="flex items-center gap-2">
            Rows per page
            <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }} className="px-2 py-1.5 bg-[#0D0D0D] border border-white/10 rounded-lg text-white">
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className="p-1.5 rounded-lg border border-white/10 disabled:opacity-30 hover:text-white" aria-label="Previous page"><ChevronLeft className="w-4 h-4" /></button>
            Page {page} of {totalPages}
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="p-1.5 rounded-lg border border-white/10 disabled:opacity-30 hover:text-white" aria-label="Next page"><ChevronRight className="w-4 h-4" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
