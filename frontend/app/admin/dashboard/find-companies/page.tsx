'use client';

import { useCallback, useEffect, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { AlertTriangle, Bot, Building2, Loader2, MailCheck, Settings } from 'lucide-react';
import Autopilot from './Autopilot';
import Companies from './Companies';
import Emailed from './Emailed';
import type { FinderSettings } from './EmailSettings';
import Setup from './Setup';
import { apiMessage, errorBox, Option, SourceOption } from './shared';

const TABS = [
  { id: 'autopilot', label: 'Autopilot', icon: Bot },
  { id: 'companies', label: 'Companies', icon: Building2 },
  { id: 'emailed', label: 'Emailed', icon: MailCheck },
  { id: 'setup', label: 'Setup', icon: Settings },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** Find companies: everything in one place, one tab at a time. */
export default function FindCompaniesPage() {
  const [tab, setTab] = useState<TabId>('autopilot');
  const [types, setTypes] = useState<Option[]>([]);
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [settings, setSettings] = useState<FinderSettings | null>(null);
  const [runningSearchId, setRunningSearchId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOptions = useCallback(async () => {
    const res = await companyFinderApi.getOptions();
    setTypes(res.data.data.businessTypes);
    setSources(res.data.data.sources);
    setRunningSearchId(res.data.data.runningSearchId || null);
  }, []);

  const loadSettings = useCallback(async () => {
    const res = await companyFinderApi.getSettings();
    setSettings(res.data.data);
  }, []);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some(t => t.id === asked)) setTab(asked as TabId);
    Promise.all([loadOptions(), loadSettings()])
      .catch(err => setError(apiMessage(err, 'Could not load Find companies.')))
      .finally(() => setLoading(false));
  }, [loadOptions, loadSettings]);

  const open = (id: TabId) => {
    setTab(id);
    window.history.replaceState(null, '', id === 'autopilot' ? window.location.pathname : `${window.location.pathname}?tab=${id}`);
  };

  const refreshSettings = () => { loadSettings().catch(() => undefined); };
  const refreshOptions = () => { loadOptions().catch(() => undefined); };

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <h1 className="text-2xl font-bold text-white">Find companies</h1>
        <div className="flex gap-1 p-1 bg-[#161616] border border-white/10 rounded-xl overflow-x-auto" role="tablist">
          {TABS.map(t => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => open(t.id)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${tab === t.id ? 'bg-[#6EE7B7]/10 text-[#6EE7B7]' : 'text-white/60 hover:text-white'}`}>
              <t.icon className="w-4 h-4" />
              {t.label}
              {t.id === 'autopilot' && settings && (
                <span className={`w-2 h-2 rounded-full ${settings.autopilotOn ? 'bg-[#6EE7B7]' : 'bg-white/20'}`} aria-label={settings.autopilotOn ? 'on' : 'off'} />
              )}
            </button>
          ))}
        </div>
      </div>

      {error && <div className={`${errorBox} mb-6`}><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>{error}</span></div>}
      {loading && <div className="flex items-center justify-center py-16 text-white/40 text-sm gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Loading</div>}

      {!loading && tab === 'autopilot' && settings && (
        <Autopilot settings={settings} types={types} sources={sources} onChanged={refreshSettings} onOpenSetup={() => open('setup')} onOpenCompanies={() => open('companies')} />
      )}
      {!loading && tab === 'companies' && (
        <Companies types={types} sources={sources} settings={settings} runningSearchId={runningSearchId} onOpenSetup={() => open('setup')} />
      )}
      {!loading && tab === 'emailed' && <Emailed />}
      {!loading && tab === 'setup' && settings && (
        <Setup sources={sources} settings={settings} onKeysChanged={refreshOptions} onSettingsSaved={refreshSettings} />
      )}
    </div>
  );
}
