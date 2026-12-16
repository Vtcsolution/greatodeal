'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { AlertTriangle, Check, Clock, KeyRound, Loader2 } from 'lucide-react';
import PlacePicker, { PlaceValue, townWithState } from './PlacePicker';
import { apiMessage, chip, errorBox, input, label, Option, panel, primaryButton, RADIUS_CHOICES, SourceOption } from './shared';

interface SourceRun { source: string; status: string; found: number; message: string }
interface SearchJob {
  id: string; status: 'running' | 'done' | 'failed'; step: string; sources: SourceRun[];
  found: number; added: number; merged: number; skippedChains: number; error: string;
}

export interface Preset { place: PlaceValue; type: string; km: number; nonce: number }

const RUN_LABEL: Record<string, string> = { waiting: 'Waiting', running: 'Searching', done: 'Done', busy: 'Busy', failed: 'Failed' };
const RUN_COLOR: Record<string, string> = { waiting: 'text-[#b3ae9f]', running: 'text-[#8fd18c]', done: 'text-[#8fd18c]', busy: 'text-amber-400', failed: 'text-[#e0705f]' };

interface Props {
  types: Option[];
  sources: SourceOption[];
  runningSearchId: string | null;
  preset: Preset | null;
  onOpenSetup: () => void;
  onDone: () => void;
}

/** Search by hand: which maps, what kind of business, where, and how far around. */
export default function FindForm({ types, sources, runningSearchId, preset, onOpenSetup, onDone }: Props) {
  const [source, setSource] = useState('all');
  const [businessType, setBusinessType] = useState('');
  const [place, setPlace] = useState<PlaceValue>({ country: '', state: '', town: '' });
  const [radiusKm, setRadiusKm] = useState(10);
  const [job, setJob] = useState<SearchJob | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A search runs in the background on the server; the page asks for progress every 3 seconds.
  const poll = useCallback((id: string) => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
    const tick = async () => {
      try {
        const next: SearchJob = (await companyFinderApi.getSearch(id)).data.data;
        setJob(next);
        if (next.status === 'running') pollTimer.current = setTimeout(tick, 3000);
        else onDone();
      } catch {
        pollTimer.current = setTimeout(tick, 5000);
      }
    };
    tick();
  }, [onDone]);

  useEffect(() => {
    if (runningSearchId) poll(runningSearchId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningSearchId]);
  useEffect(() => () => { if (pollTimer.current) clearTimeout(pollTimer.current); }, []);

  // "Fill Find companies" from the best places list.
  useEffect(() => {
    if (!preset) return;
    setPlace(preset.place);
    setBusinessType(preset.type);
    setRadiusKm(preset.km);
  }, [preset]);

  const running = job?.status === 'running';
  const readySources = sources.filter(s => s.ready);
  const typeLabel = types.find(t => t.id === businessType)?.label || '';

  const start = async () => {
    setError('');
    if (!businessType || !place.country || !place.town.trim()) {
      setError('Pick a kind of business, a country and a town.');
      return;
    }
    setStarting(true);
    try {
      const res = await companyFinderApi.startSearch({ businessType, country: place.country, town: townWithState(place), radiusKm, source });
      setJob(null);
      poll(res.data.data.searchId);
    } catch (err) {
      setError(apiMessage(err, 'Could not start the search.'));
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className={`${panel} p-4 sm:p-5 mb-4`} id="find-form">
      <h2 className="text-xl font-medium text-[#f6f4ee] mb-3">Find companies</h2>
      <div className="flex flex-wrap gap-2 mb-4">
        <button onClick={() => setSource('all')} className={chip(source === 'all')}>All sources (best)</button>
        {sources.map(s => s.ready ? (
          <button key={s.id} onClick={() => setSource(s.id)} className={chip(source === s.id)}>{s.label} ({s.note.toLowerCase()})</button>
        ) : (
          <button key={s.id} onClick={onOpenSetup} className={`${chip(false)} border-dashed`}><KeyRound className="w-3.5 h-3.5" /> {s.label}: add a key</button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.2fr_1.2fr_1.2fr_0.8fr_auto] gap-3 items-end">
        <div>
          <label className={label}>Kind of business</label>
          <select value={businessType} onChange={e => setBusinessType(e.target.value)} className={input}>
            <option value="">Choose a kind</option>
            {types.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </div>
        <PlacePicker value={place} onChange={setPlace} />
        <div>
          <label className={label}>Around the town</label>
          <select value={radiusKm} onChange={e => setRadiusKm(Number(e.target.value))} className={input}>
            {RADIUS_CHOICES.map(km => <option key={km} value={km}>{km} km</option>)}
          </select>
        </div>
        <button onClick={start} disabled={running || starting || readySources.length === 0} className={`${primaryButton} !h-10 !px-4`}>
          {(running || starting) && <Loader2 className="w-4 h-4 animate-spin" />} Find companies
        </button>
      </div>

      <p className="text-[16px] text-[#b3ae9f] mt-3">
        {businessType && place.town.trim()
          ? `Searching ${radiusKm} km around ${townWithState(place)} for ${typeLabel.toLowerCase()} on ${source === 'all' ? readySources.map(s => s.label).join(', ') : sources.find(s => s.id === source)?.label}. `
          : ''}
        Each company is added once, even when several maps have it. Big chains and companies with no website are skipped. Each website is then read, and only companies with an email address are listed.
      </p>

      {error && <div className={`${errorBox} mt-3`}><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>{error}</span></div>}

      {job && (
        <div className={`rounded-xl border px-3.5 py-3 mt-3 text-[16px] ${job.status === 'failed' ? 'bg-red-500/[0.07] border-red-500/25' : 'bg-[#141410] border-[#3a372f]'}`}>
          <p className="flex items-center gap-2 font-semibold text-[#f6f4ee]">
            {job.status === 'running' && <Loader2 className="w-4 h-4 animate-spin text-[#8fd18c]" />}
            {job.status === 'done' && <Check className="w-4 h-4 text-[#8fd18c]" />}
            {job.status === 'failed' && <Clock className="w-4 h-4 text-amber-400" />}
            {job.status === 'running' ? job.step : job.status === 'done' ? 'Search finished' : 'Search did not finish'}
            {job.status === 'running' && <span className="font-normal text-[#b3ae9f]">You can leave this page; the search keeps running.</span>}
          </p>
          {job.status === 'failed' && <p className="text-[#e0705f] mt-1">{job.error}</p>}
          <p className="flex flex-wrap gap-x-5 gap-y-1 mt-1.5 text-[#e2ded2]">
            {job.sources.map(s => (
              <span key={s.source}>
                {sources.find(o => o.id === s.source)?.label || s.source}: <span className={RUN_COLOR[s.status] || ''}>{RUN_LABEL[s.status] || s.status}</span>
                {s.status === 'done' && <span className="text-[#b3ae9f]"> ({s.found} found)</span>}
                {s.message && <span className="text-[#b3ae9f]"> - {s.message}</span>}
              </span>
            ))}
          </p>
          {job.status === 'done' && (
            <p className="text-[#e2ded2] mt-1.5">
              {job.added} new {job.added === 1 ? 'company' : 'companies'} added. {job.merged} already saved or found twice. {job.skippedChains} chains skipped. Their websites are now read in the background.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
