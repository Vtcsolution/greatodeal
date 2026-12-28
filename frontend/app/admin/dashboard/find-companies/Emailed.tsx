'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { companyFinderApi } from '@/lib/api';
import { ChevronLeft, ChevronRight, Globe, Info, Loader2, Mail, RotateCcw, Search } from 'lucide-react';
import { apiMessage, chip, CompanyRow, input, panel, siteLabel, siteLink, when } from './shared';

const FILTERS = [
  { id: 'all', label: 'All sent' },
  { id: 'opened', label: 'Opened' },
  { id: 'not_opened', label: 'Not opened' },
  { id: 'clicked', label: 'Clicked' },
  { id: 'opened_no_reply', label: 'Opened but no reply' },
  { id: 'replied', label: 'Replied' },
  { id: 'won', label: 'Won' },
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
  if (row.followUpState === 'sent') return <span className="text-[#e2ded2]">Sent {when(row.followUpSentAt)}</span>;
  if (row.followUpState === 'queued') return <span className="text-[#e2ded2]">Planned {when(row.followUpAt)}</span>;
  if (row.followUpState === 'sending') return <span className="text-[#8fd18c]">Sending now</span>;
  if (row.followUpState === 'failed') {
    return (
      <span className="text-red-400">
        Failed: {row.followUpError || 'unknown error'}
        <button onClick={onRetry} className="flex items-center gap-1 text-[#8fd18c] hover:underline mt-1"><RotateCcw className="w-3 h-3" /> Try again</button>
      </span>
    );
  }
  return <span className="text-[#8c8779]">None</span>;
}

/** Every company that got its email, with opens, clicks and replies. */
export default function Emailed({ startFilter = 'all' }: { startFilter?: string }) {
  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ sent: 0, opened: 0, clicked: 0, replied: 0, won: 0 });
  const [filter, setFilter] = useState(startFilter);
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
    { label: 'Deals won', value: String(stats.won || 0), note: percent(stats.won || 0, stats.sent) },
  ];

  return (
    <div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        {cards.map(c => (
          <div key={c.label} className={`${panel} p-4 sm:p-5`}>
            <p className="text-sm font-medium text-[#b3ae9f]">{c.label}</p>
            <p className="text-2xl font-bold text-[#f6f4ee] mt-1">{c.value}</p>
            <p className="text-sm text-[#b3ae9f] mt-0.5">{c.note}</p>
          </div>
        ))}
      </div>
      <p className="flex items-start gap-2 text-sm text-[#b3ae9f] mb-6">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        Opens are a rough signal, not a fact. Some mail apps load pictures on their own (an open that nobody saw), and others block pictures (a read that is not counted). Clicks and replies are reliable.
      </p>

      <div className={`${panel} overflow-hidden`}>
        <div className="p-4 sm:p-6 border-b border-[#3a372f]">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-4">
            <h2 className="text-lg font-semibold text-[#f6f4ee]">Emailed <span className="text-[#b3ae9f] text-sm font-normal">({total})</span></h2>
            <form onSubmit={e => { e.preventDefault(); setPage(1); setAppliedQuery(query.trim()); }} className="flex gap-2 w-full lg:w-96">
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name, domain or email" className={input} />
              <button type="submit" className="inline-flex items-center justify-center h-10 px-3.5 border border-[#4d4a40] rounded-full text-[#f6f4ee] hover:bg-white/[0.06]" aria-label="Search"><Search className="w-4 h-4" /></button>
            </form>
          </div>
          <div className="flex flex-wrap gap-2">
            {FILTERS.map(f => (
              <button key={f.id} onClick={() => { setFilter(f.id); setPage(1); }} className={chip(filter === f.id)}>{f.label}</button>
            ))}
          </div>
        </div>

        {error && <p className="p-6 text-sm text-red-300">{error}</p>}
        {loading && <div className="flex items-center justify-center py-16 text-[#b3ae9f] text-sm gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Loading</div>}
        {!loading && !error && rows.length === 0 && (
          <p className="p-10 text-center text-sm text-[#b3ae9f]">{stats.sent === 0 ? 'No company has been emailed yet.' : 'No companies match.'}</p>
        )}

        {!loading && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-sm text-[#b3ae9f] border-b border-[#3a372f]">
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
                  <tr key={r.id} className="border-b border-[#3a372f]/60 hover:bg-white/[0.02]">
                    <td className="px-4 sm:px-6 py-3 align-top">
                      <p className="font-medium text-[#f6f4ee]">{r.name}</p>
                      <p className="text-sm text-[#e2ded2] flex items-center gap-1.5 mt-1 break-all"><Mail className="w-3 h-3 shrink-0 text-[#8c8779]" />{r.email}</p>
                      <Link href={`/admin/dashboard/conversation/${r.id}`} className="inline-flex items-center gap-1.5 mt-1 text-sm font-semibold text-[#8fd18c] hover:underline"><Mail className="w-3 h-3" /> Emails</Link>
                      {r.website && (
                        <a href={siteLink(r.website)} target="_blank" rel="noopener noreferrer nofollow" className="text-sm text-[#8fd18c] hover:underline flex items-center gap-1.5 mt-0.5 break-all">
                          <Globe className="w-3 h-3 shrink-0" />{siteLabel(r.website)}
                        </a>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-[#e2ded2] whitespace-nowrap">{when(r.emailedAt)}</td>
                    <td className="px-4 py-3 align-top text-[#e2ded2]">
                      {r.opens > 0 ? <><span className="text-[#f6f4ee]">{r.opens}</span><span className="block text-sm text-[#b3ae9f] whitespace-nowrap">first {when(r.firstOpenedAt)}</span></> : <span className="text-[#8c8779]">0</span>}
                    </td>
                    <td className="px-4 py-3 align-top text-[#e2ded2]">
                      {r.clicks > 0 ? <><span className="text-[#8fd18c]">Yes ({r.clicks})</span><span className="block text-sm text-[#b3ae9f] whitespace-nowrap">first {when(r.firstClickedAt)}</span></> : <span className="text-[#8c8779]">No</span>}
                    </td>
                    <td className="px-4 py-3 align-top text-sm max-w-[200px]"><FollowUp row={r} onRetry={() => retryFollowUp(r)} /></td>
                    <td className="px-4 py-3 align-top">
                      <select value={r.result} onChange={e => setResult(r, e.target.value)}
                        className={`px-2 py-1.5 bg-[#141410] border border-[#3a372f] rounded-lg text-sm ${r.result === 'waiting' ? 'text-[#e2ded2]' : r.result === 'not_interested' ? 'text-[#b3ae9f]' : 'text-[#8fd18c]'}`}>
                        {RESULTS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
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
    </div>
  );
}
