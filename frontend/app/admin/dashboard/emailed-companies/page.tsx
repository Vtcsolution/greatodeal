'use client';

import { useCallback, useEffect, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { ChevronLeft, ChevronRight, Globe, Info, Loader2, Mail, RotateCcw, Search } from 'lucide-react';
import { apiMessage, chip, CompanyRow, input, panel, siteLabel, siteLink, when } from '../find-companies/shared';

const FILTERS = [
  { id: 'all', label: 'All sent' },
  { id: 'opened', label: 'Opened' },
  { id: 'not_opened', label: 'Not opened' },
  { id: 'clicked', label: 'Clicked' },
  { id: 'opened_no_reply', label: 'Opened but no reply' },
  { id: 'replied', label: 'Replied' },
];

const RESULTS = [
  { id: 'waiting', label: 'Waiting' },
  { id: 'replied', label: 'Replied' },
  { id: 'meeting', label: 'Meeting booked' },
  { id: 'won', label: 'Won' },
  { id: 'not_interested', label: 'Not interested' },
];

const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%');

function FollowUp({ row, onRetry }: { row: CompanyRow; onRetry: () => void }) {
  if (row.unsubscribed) return <span className="text-amber-300">Unsubscribed</span>;
  if (row.followUpState === 'sent') return <span className="text-white/60">Sent {when(row.followUpSentAt)}</span>;
  if (row.followUpState === 'queued') return <span className="text-white/60">Planned {when(row.followUpAt)}</span>;
  if (row.followUpState === 'sending') return <span className="text-[#6EE7B7]">Sending now</span>;
  if (row.followUpState === 'failed') {
    return (
      <span className="text-red-400">
        Failed: {row.followUpError || 'unknown error'}
        <button onClick={onRetry} className="flex items-center gap-1 text-[#6EE7B7] hover:underline mt-1"><RotateCcw className="w-3 h-3" /> Try again</button>
      </span>
    );
  }
  return <span className="text-white/30">None</span>;
}

export default function EmailedCompaniesPage() {
  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ sent: 0, opened: 0, clicked: 0, replied: 0 });
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const res = await companyFinderApi.listEmailed({ filter, q: appliedQuery, page, pageSize });
      setRows(res.data.data.rows);
      setTotal(res.data.data.total);
      setStats(res.data.data.stats);
    } catch (err) {
      setError(apiMessage(err, 'Could not load the emailed companies.'));
    } finally {
      setLoading(false);
    }
  }, [filter, appliedQuery, page, pageSize]);

  useEffect(() => { load(); }, [load]);

  const setResult = async (row: CompanyRow, result: string) => {
    setRows(prev => prev.map(r => (r.id === row.id ? { ...r, result } : r)));
    try {
      await companyFinderApi.setResult(row.id, result);
      load(true);
    } catch (err) {
      setError(apiMessage(err, 'Could not save the result.'));
      load(true);
    }
  };

  const retryFollowUp = async (row: CompanyRow) => {
    try {
      await companyFinderApi.retryFollowUp(row.id);
    } catch (err) {
      setError(apiMessage(err, 'Could not retry the follow-up.'));
    }
    load(true);
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const cards = [
    { label: 'Sent', value: String(stats.sent), note: 'companies emailed' },
    { label: 'Opened', value: String(stats.opened), note: percent(stats.opened, stats.sent) },
    { label: 'Clicked', value: String(stats.clicked), note: percent(stats.clicked, stats.sent) },
    { label: 'Replied', value: String(stats.replied), note: percent(stats.replied, stats.sent) },
  ];

  return (
    <div className="max-w-7xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-white mb-1">Emailed companies</h1>
        <p className="text-sm text-white/50">Every company that got its email. A company stays here for good and is never emailed a first time again.</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        {cards.map(c => (
          <div key={c.label} className={`${panel} p-4 sm:p-5`}>
            <p className="text-xs font-medium text-white/50">{c.label}</p>
            <p className="text-2xl font-bold text-white mt-1">{c.value}</p>
            <p className="text-xs text-white/40 mt-0.5">{c.note}</p>
          </div>
        ))}
      </div>
      <p className="flex items-start gap-2 text-xs text-white/40 mb-6">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        Opens are a rough signal, not a fact. Some mail apps load pictures on their own (an open that nobody saw), and others block pictures (a read that is not counted). Clicks and replies are reliable.
      </p>

      <div className={`${panel} overflow-hidden`}>
        <div className="p-4 sm:p-6 border-b border-white/10">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-4">
            <h2 className="text-lg font-semibold text-white">Emailed <span className="text-white/40 text-sm font-normal">({total})</span></h2>
            <form onSubmit={e => { e.preventDefault(); setPage(1); setAppliedQuery(query.trim()); }} className="flex gap-2 w-full lg:w-96">
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name, domain or email" className={input} />
              <button type="submit" className="px-4 py-3 bg-white/[0.04] border border-white/10 rounded-xl text-white hover:border-[#6EE7B7]/40" aria-label="Search"><Search className="w-4 h-4" /></button>
            </form>
          </div>
          <div className="flex flex-wrap gap-2">
            {FILTERS.map(f => (
              <button key={f.id} onClick={() => { setFilter(f.id); setPage(1); }} className={chip(filter === f.id)}>{f.label}</button>
            ))}
          </div>
        </div>

        {error && <p className="p-6 text-sm text-red-300">{error}</p>}
        {loading && <div className="flex items-center justify-center py-16 text-white/40 text-sm gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Loading</div>}
        {!loading && !error && rows.length === 0 && (
          <p className="p-10 text-center text-sm text-white/40">{stats.sent === 0 ? 'No company has been emailed yet.' : 'No companies match.'}</p>
        )}

        {!loading && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-white/40 border-b border-white/10">
                  <th className="px-4 sm:px-6 py-3 font-medium">Company</th>
                  <th className="px-4 py-3 font-medium">Sent</th>
                  <th className="px-4 py-3 font-medium">Opens</th>
                  <th className="px-4 py-3 font-medium">Clicked</th>
                  <th className="px-4 py-3 font-medium">Follow-up</th>
                  <th className="px-4 py-3 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className="border-b border-white/[0.05] hover:bg-white/[0.02]">
                    <td className="px-4 sm:px-6 py-3 align-top">
                      <p className="font-medium text-white">{r.name}</p>
                      <p className="text-xs text-white/60 flex items-center gap-1.5 mt-1 break-all"><Mail className="w-3 h-3 shrink-0 text-white/30" />{r.email}</p>
                      {r.website && (
                        <a href={siteLink(r.website)} target="_blank" rel="noopener noreferrer nofollow" className="text-xs text-[#6EE7B7] hover:underline flex items-center gap-1.5 mt-0.5 break-all">
                          <Globe className="w-3 h-3 shrink-0" />{siteLabel(r.website)}
                        </a>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-white/60 whitespace-nowrap">{when(r.emailedAt)}</td>
                    <td className="px-4 py-3 align-top text-white/60">
                      {r.opens > 0 ? <><span className="text-white">{r.opens}</span><span className="block text-xs text-white/40 whitespace-nowrap">first {when(r.firstOpenedAt)}</span></> : <span className="text-white/30">0</span>}
                    </td>
                    <td className="px-4 py-3 align-top text-white/60">
                      {r.clicks > 0 ? <><span className="text-emerald-400">Yes ({r.clicks})</span><span className="block text-xs text-white/40 whitespace-nowrap">first {when(r.firstClickedAt)}</span></> : <span className="text-white/30">No</span>}
                    </td>
                    <td className="px-4 py-3 align-top text-xs max-w-[200px]"><FollowUp row={r} onRetry={() => retryFollowUp(r)} /></td>
                    <td className="px-4 py-3 align-top">
                      <select value={r.result} onChange={e => setResult(r, e.target.value)}
                        className={`px-2 py-1.5 bg-[#0D0D0D] border border-white/10 rounded-lg text-xs ${r.result === 'waiting' ? 'text-white/60' : r.result === 'not_interested' ? 'text-white/40' : 'text-emerald-400'}`}>
                        {RESULTS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </select>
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
