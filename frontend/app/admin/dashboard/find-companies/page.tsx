'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { AlertTriangle, ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';
import Autopilot from './Autopilot';
import type { BestPlace } from './bestPlaces';
import Companies from './Companies';
import Emailed from './Emailed';
import type { FinderSettings } from './EmailSettings';
import FindForm, { Preset } from './FindForm';
import Setup from './Setup';
import { apiMessage, Counts, errorBox, input, noteBox, Option, panel, primaryButton, SourceOption } from './shared';

const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%');

/** Find companies: autopilot, search and the list on one page; emailed companies one click away. */
export default function FindCompaniesPage() {
  const [view, setView] = useState<'main' | 'emailed'>('main');
  const [emailedFilter, setEmailedFilter] = useState('all');
  const [stats, setStats] = useState<{ sent: number; opened: number; clicked: number; replied: number } | null>(null);
  const [types, setTypes] = useState<Option[]>([]);
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [settings, setSettings] = useState<FinderSettings | null>(null);
  const [runningSearchId, setRunningSearchId] = useState<string | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [address, setAddress] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const [error, setError] = useState('');
  const setupRef = useRef<HTMLDetailsElement>(null);

  const loadOptions = useCallback(async () => {
    const res = await companyFinderApi.getOptions();
    setTypes(res.data.data.businessTypes);
    setSources(res.data.data.sources);
    setRunningSearchId(res.data.data.runningSearchId || null);
  }, []);

  const loadSettings = useCallback(async () => {
    setSettings((await companyFinderApi.getSettings()).data.data);
  }, []);

  const loadCounts = useCallback(async () => {
    setCounts((await companyFinderApi.getCounts()).data.data);
    companyFinderApi.listEmailed({ filter: 'all', q: '', page: 1, pageSize: 50 }).then(res => setStats(res.data.data.stats)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'emailed') setView('emailed');
    Promise.all([loadOptions(), loadSettings(), loadCounts()])
      .catch(err => setError(apiMessage(err, 'Could not load Find companies.')))
      .finally(() => setLoading(false));
    const timer = setInterval(() => { loadCounts().catch(() => undefined); }, 30000);
    return () => clearInterval(timer);
  }, [loadOptions, loadSettings, loadCounts]);

  const show = (next: 'main' | 'emailed', filter = 'all') => {
    setEmailedFilter(filter);
    setView(next);
    window.history.replaceState(null, '', next === 'emailed' ? `${window.location.pathname}?tab=emailed` : window.location.pathname);
    window.scrollTo({ top: 0 });
  };

  const saveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingAddress(true);
    setError('');
    try {
      await companyFinderApi.saveSettings({ ...settings, postalAddress: address.trim() });
      await loadSettings();
    } catch (err) {
      setError(apiMessage(err, 'Could not save the address.'));
    } finally {
      setSavingAddress(false);
    }
  };

  const openSetup = () => {
    setSetupOpen(true);
    setTimeout(() => setupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const fill = (place: BestPlace) => {
    setPreset({ place: { country: place.country, state: place.state, town: place.town }, type: place.type, km: place.km || 25, nonce: Date.now() });
    setTimeout(() => document.getElementById('find-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const refreshCounts = useCallback(() => { loadCounts().catch(() => undefined); }, [loadCounts]);
  const refreshSettings = () => { loadSettings().catch(() => undefined); refreshCounts(); };
  const refreshOptions = () => { loadOptions().catch(() => undefined); };
  const searchDone = useCallback(() => { setRefreshKey(k => k + 1); refreshCounts(); }, [refreshCounts]);
  const strong = 'font-semibold text-[#f6f4ee]';

  if (view === 'emailed') {
    return (
      <div className="max-w-[1550px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 text-[#f6f4ee]">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
          <div>
            <h1 className="text-xl font-medium">Emailed companies</h1>
            <p className="text-sm text-[#b3ae9f]">Every company that got its email. It stays here for good and is never emailed a first time again.</p>
          </div>
          <button onClick={() => show('main')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#8fd18c] hover:underline">
            <ArrowLeft className="w-4 h-4" /> Find companies
          </button>
        </div>
        <Emailed key={emailedFilter} startFilter={emailedFilter} />
      </div>
    );
  }

  return (
    <div className="max-w-[1550px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 text-[#f6f4ee]">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-2">
        <div>
          <h1 className="text-xl font-medium">Find companies</h1>
          <p className="text-sm text-[#b3ae9f]">Find independent businesses, read their websites, and email each one once, at its best time.</p>
        </div>
        <button onClick={() => show('emailed')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#8fd18c] hover:underline">
          Emailed companies{counts ? ` (${counts.emailed})` : ''} <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {counts && settings && (
        <div className="text-sm text-[#e2ded2] space-y-1.5 mb-3">
          <p>
            <span className={strong}>{counts.sentToday}</span> emails sent today (no daily limit) · <span className={strong}>{counts.queued}</span> waiting, one about every {settings.pauseSeconds} seconds{counts.sentFrom ? ` · sent from ${counts.sentFrom}` : ''}
          </p>
          <p>
            <span className={strong}>{counts.ready}</span> ready to send (website read and an email found) · <span className={strong}>{counts.callNow}</span> good to call now · <span className={strong}>{counts.emailNow}</span> good to email now
          </p>
        </div>
      )}

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
          {[
            { id: 'all', label: 'Emailed', n: stats.sent, note: 'companies emailed' },
            { id: 'opened', label: 'Opened', n: stats.opened, note: share(stats.opened, stats.sent) },
            { id: 'clicked', label: 'Clicked', n: stats.clicked, note: share(stats.clicked, stats.sent) },
            { id: 'replied', label: 'Replied', n: stats.replied, note: share(stats.replied, stats.sent) },
          ].map(c => (
            <button key={c.id} onClick={() => show('emailed', c.id)} className={`${panel} p-4 text-left hover:border-[#3d8547] transition-colors`}>
              <span className="block text-[16px] font-medium text-[#b3ae9f]">{c.label}</span>
              <span className="block text-2xl font-bold text-[#f6f4ee] mt-0.5">{c.n}</span>
              <span className="block text-sm text-[#b3ae9f] mt-0.5">{c.note} · see the list</span>
            </button>
          ))}
        </div>
      )}

      {error && <div className={`${errorBox} mb-3`}><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>{error}</span></div>}
      {settings && !settings.postalAddress && (
        <form onSubmit={saveAddress} className={`${noteBox} mb-3`}>
          <p className="mb-2">Type your business postal address here. It goes under every email (the law in the US and other countries asks for it), and no email is sent without it.</p>
          <div className="flex flex-wrap gap-2">
            <input value={address} onChange={e => setAddress(e.target.value)} maxLength={300} placeholder="Street, city, postcode, country" className={`${input} flex-1 min-w-[16rem]`} />
            <button type="submit" disabled={savingAddress || address.trim().length < 8} className={`${primaryButton} !h-10 !px-4`}>Save address</button>
          </div>
        </form>
      )}
      {sources.length > 0 && sources.filter(s => s.ready).length === 1 && (
        <p className={`${noteBox} mb-3`}>
          Only OpenStreetMap is in use. Add the free TomTom and Geoapify keys in <button onClick={openSetup} className="underline hover:text-white">Settings and keys</button> to find many more companies.
        </p>
      )}
      {loading && <div className="flex items-center justify-center py-16 text-[#b3ae9f] text-sm gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Loading</div>}

      {!loading && settings && <Autopilot settings={settings} types={types} counts={counts} onChanged={refreshSettings} onFill={fill} />}

      {!loading && <FindForm types={types} sources={sources} runningSearchId={runningSearchId} preset={preset} onOpenSetup={openSetup} onDone={searchDone} />}

      {!loading && (
        <details ref={setupRef} open={setupOpen} onToggle={e => setSetupOpen((e.target as HTMLDetailsElement).open)} className={`${panel} mb-4 scroll-mt-24`}>
          <summary className="px-4 py-3 text-[18px] font-semibold cursor-pointer select-none">
            Settings and keys <span className="font-normal text-[#b3ae9f]">(map keys, the email words, the WhatsApp message, your postal address)</span>
          </summary>
          {settings && (
            <div className="px-4 pb-4">
              <Setup key={settings.postalAddress} sources={sources} settings={settings} onKeysChanged={refreshOptions} onSettingsSaved={() => { refreshSettings(); setRefreshKey(k => k + 1); }} />
            </div>
          )}
        </details>
      )}

      {!loading && <Companies types={types} settings={settings} counts={counts} refreshKey={refreshKey} onChanged={refreshCounts} />}
    </div>
  );
}
