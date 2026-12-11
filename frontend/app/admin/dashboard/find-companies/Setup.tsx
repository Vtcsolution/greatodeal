'use client';

import { useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { Check, ExternalLink, KeyRound, Loader2 } from 'lucide-react';
import EmailSettings, { FinderSettings } from './EmailSettings';
import { apiMessage, input, panel, plainButton, SourceOption } from './shared';

/** Where each key comes from, step by step. */
const GUIDE: Record<string, { cost: string; link: string; linkLabel: string; steps: string[] }> = {
  tomtom: {
    cost: 'Free plan',
    link: 'https://developer.tomtom.com/',
    linkLabel: 'developer.tomtom.com',
    steps: ['Make a free account and sign in.', 'Open "API & SDK Keys" in the dashboard.', 'Copy the key that is already there (or make one) and paste it below.'],
  },
  geoapify: {
    cost: 'Free plan',
    link: 'https://myprojects.geoapify.com/',
    linkLabel: 'myprojects.geoapify.com',
    steps: ['Make a free account and sign in.', 'Create a project (any name).', 'Copy the API key of the project and paste it below.'],
  },
  google: {
    cost: 'Paid, optional. Google asks for a payment card and charges per search.',
    link: 'https://console.cloud.google.com/',
    linkLabel: 'console.cloud.google.com',
    steps: ['Create a project and switch on billing.', 'In "APIs & Services", enable "Places API (New)".', 'In "Credentials", create an API key and paste it below.'],
  },
};

interface Props {
  sources: SourceOption[];
  settings: FinderSettings;
  onKeysChanged: () => void;
  onSettingsSaved: () => void;
}

/** Keys for the map sources, and the email text. */
export default function Setup({ sources, settings, onKeysChanged, onSettingsSaved }: Props) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = async (source: SourceOption) => {
    setBusy(source.id);
    setErrors(e => ({ ...e, [source.id]: '' }));
    try {
      await companyFinderApi.saveKey(source.id, (values[source.id] || '').trim());
      setValues(v => ({ ...v, [source.id]: '' }));
      onKeysChanged();
    } catch (err) {
      setErrors(e => ({ ...e, [source.id]: apiMessage(err, 'Could not save the key.') }));
    } finally {
      setBusy('');
    }
  };

  const remove = async (source: SourceOption) => {
    if (!window.confirm(`Remove the ${source.label} key?`)) return;
    setBusy(source.id);
    await companyFinderApi.removeKey(source.id).catch(() => undefined);
    setBusy('');
    onKeysChanged();
  };

  return (
    <div>
      <div className={`${panel} p-4 sm:p-6 mb-6`}>
        <div className="flex items-center gap-3 mb-1">
          <KeyRound className="w-5 h-5 text-[#6EE7B7]" />
          <h2 className="text-base font-semibold text-white">Keys for finding companies</h2>
        </div>
        <p className="text-sm text-white/50 mb-5">
          OpenStreetMap works without a key, so you can start right away. Each extra source finds more companies. Sending email needs no key: it uses the site's own mailbox.
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {sources.filter(s => s.needsKey).map(s => {
            const guide = GUIDE[s.id];
            const value = values[s.id] || '';
            return (
              <div key={s.id} className="p-4 bg-[#0D0D0D] border border-white/10 rounded-xl flex flex-col">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <p className="text-sm font-semibold text-white">{s.label}</p>
                  {s.ready
                    ? <span className="flex items-center gap-1 text-xs text-emerald-400"><Check className="w-3.5 h-3.5" /> Key saved</span>
                    : <span className="text-xs text-white/40">No key yet</span>}
                </div>
                {guide && (
                  <>
                    <p className="text-xs text-white/40 mb-3">{guide.cost}</p>
                    <ol className="list-decimal list-inside space-y-1 text-xs text-white/60 mb-3">
                      <li>
                        Open{' '}
                        <a href={guide.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#6EE7B7] hover:underline">
                          {guide.linkLabel} <ExternalLink className="w-3 h-3" />
                        </a>
                      </li>
                      {guide.steps.map(step => <li key={step}>{step}</li>)}
                    </ol>
                  </>
                )}
                <div className="mt-auto space-y-2">
                  <input type="password" autoComplete="off" value={value} onChange={e => setValues(v => ({ ...v, [s.id]: e.target.value }))}
                    placeholder={s.ready ? 'Paste a new key to replace it' : 'Paste the key here'} className={input} />
                  <div className="flex gap-2">
                    <button onClick={() => save(s)} disabled={busy === s.id || value.trim().length < 8}
                      className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-[#6EE7B7] text-[#0D0D0D] font-semibold text-sm rounded-xl hover:opacity-90 disabled:opacity-40">
                      {busy === s.id && <Loader2 className="w-4 h-4 animate-spin" />} Save key
                    </button>
                    {s.ready && <button onClick={() => remove(s)} disabled={busy === s.id} className={`${plainButton} !py-2.5`}>Remove</button>}
                  </div>
                  {errors[s.id] && <p className="text-xs text-red-400">{errors[s.id]}</p>}
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-white/30 mt-4">Keys are stored encrypted and are never shown again after saving.</p>
      </div>

      <EmailSettings settings={settings} onSaved={onSettingsSaved} startOpen />
    </div>
  );
}
