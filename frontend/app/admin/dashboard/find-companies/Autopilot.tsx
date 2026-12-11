'use client';

import { useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { AlertTriangle, Bot, Check, Loader2, Plus, Trash2 } from 'lucide-react';
import type { FinderSettings } from './EmailSettings';
import { apiMessage, chip, COUNTRY_NAMES, input, label, Option, panel, plainButton, primaryButton, SourceOption, when } from './shared';

const MOST_AT_ONCE = 60;

interface Props {
  settings: FinderSettings;
  types: Option[];
  sources: SourceOption[];
  onChanged: () => void;
  onOpenSetup: () => void;
  onOpenCompanies: () => void;
}

/**
 * Autopilot: pick the kinds of business and the towns once, switch it on, and
 * it finds the companies, reads their websites and emails them at the best
 * time, with one follow-up. Off until the admin turns it on.
 */
export default function Autopilot({ settings, types, sources, onChanged, onOpenSetup, onOpenCompanies }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const [country, setCountry] = useState('');
  const [towns, setTowns] = useState('');
  const [radiusKm, setRadiusKm] = useState('10');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const on = settings.autopilotOn;
  const typeLabel = (id: string) => types.find(t => t.id === id)?.label || id;
  const townList = Array.from(new Set(towns.split(/[\n,;]+/).map(t => t.trim()).filter(Boolean)));
  const combos = picked.length * townList.length;
  const readySources = sources.filter(s => s.ready);
  const hasAddress = !!settings.postalAddress;
  const hasPlaces = settings.places.length > 0;

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      setNote(await work());
      onChanged();
    } catch (err) {
      setError(apiMessage(err, 'That did not work.'));
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => {
    const turnOn = !on;
    if (turnOn && !window.confirm('Turn autopilot on? It will search the places on the list and email the companies it finds, at the best time, without asking you each time.')) return;
    run(async () => {
      const res = await companyFinderApi.setAutopilot(turnOn);
      if (turnOn) return 'Autopilot is on.';
      const n = res.data.data.returned as number;
      return `Autopilot is off. ${n} ${n === 1 ? 'company' : 'companies'} went back to the Companies tab.`;
    });
  };

  const addPlaces = () => run(async () => {
    let added = 0;
    let already = 0;
    let failed = '';
    for (const businessType of picked) {
      for (const town of townList) {
        try {
          await companyFinderApi.addPlace({ businessType, country: country.trim(), town, radiusKm: Number(radiusKm) });
          added += 1;
        } catch (err) {
          const message = apiMessage(err, 'could not be added');
          if (/already/i.test(message)) already += 1;
          else failed = message;
        }
      }
    }
    if (added > 0) { setTowns(''); setPicked([]); }
    return `${added} added.${already ? ` ${already} already on the list.` : ''}${failed ? ` Some were not added: ${failed}` : ''}`;
  });

  const removePlace = (id: string) => run(async () => {
    await companyFinderApi.removePlace(id);
    return 'Removed.';
  });

  const steps = [
    { done: hasAddress, text: hasAddress ? 'Email text and postal address are set' : 'Add your postal address (needed before any email can go out)', action: hasAddress ? null : { label: 'Open Setup', go: onOpenSetup } },
    { done: hasPlaces, text: hasPlaces ? `${settings.places.length} ${settings.places.length === 1 ? 'place' : 'places'} on the list` : 'Add at least one place below', action: null },
    { done: true, text: `${readySources.length} of ${sources.length} map sources ready (${readySources.map(s => s.label).join(', ')})`, action: readySources.length < sources.length ? { label: 'Add keys for more', go: onOpenSetup } : null },
  ];

  return (
    <div className="space-y-6">
      {/* The switch */}
      <div className={`${panel} p-4 sm:p-6`}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <Bot className={`w-6 h-6 shrink-0 mt-0.5 ${on ? 'text-[#6EE7B7]' : 'text-white/40'}`} />
            <div>
              <p className="text-lg font-semibold text-white">Autopilot is {on ? 'on' : 'off'}</p>
              <p className="text-sm text-white/50 mt-1 max-w-2xl">
                It searches each place on the list, reads the websites, and emails every company that has an email address: once, Tuesday to Thursday, 9 am to noon in the company's own time, with one follow-up if there is no reply. Each place is searched again every two weeks.
              </p>
            </div>
          </div>
          <button onClick={toggle} disabled={busy} role="switch" aria-checked={on} aria-label="Autopilot"
            className={`relative w-14 h-8 rounded-full shrink-0 transition-colors disabled:opacity-50 ${on ? 'bg-[#6EE7B7]' : 'bg-white/15'}`}>
            <span className={`absolute top-1 left-1 w-6 h-6 rounded-full bg-white transition-transform ${on ? 'translate-x-6' : ''}`} />
          </button>
        </div>

        <ul className="mt-5 pt-5 border-t border-white/[0.06] space-y-2 text-sm">
          {steps.map(s => (
            <li key={s.text} className="flex flex-wrap items-center gap-2">
              {s.done ? <Check className="w-4 h-4 text-emerald-400 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />}
              <span className={s.done ? 'text-white/70' : 'text-amber-200'}>{s.text}</span>
              {s.action && <button onClick={s.action.go} className="text-[#6EE7B7] hover:underline">{s.action.label}</button>}
            </li>
          ))}
        </ul>
        {on && (!hasAddress || !hasPlaces) && (
          <p className="text-sm text-amber-200 mt-3">Autopilot is on but cannot do its work until the points above are done.</p>
        )}
        <p className="text-xs text-white/40 mt-3">
          Companies without an email address are not emailed. You find them in the <button onClick={onOpenCompanies} className="underline hover:text-white">Companies</button> tab to call by hand.
        </p>
      </div>

      {/* Add places */}
      <div className={`${panel} p-4 sm:p-6`}>
        <h2 className="text-base font-semibold text-white mb-4">Add places to work through</h2>

        <label className={label}>Kinds of business (pick one or more)</label>
        <div className="flex flex-wrap gap-2 mb-5">
          {types.map(t => (
            <button key={t.id} onClick={() => setPicked(p => (p.includes(t.id) ? p.filter(x => x !== t.id) : [...p, t.id]))} className={chip(picked.includes(t.id))}>{t.label}</button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 mb-4">
          <div>
            <label className={label}>Country</label>
            <input value={country} onChange={e => setCountry(e.target.value)} list="autopilot-countries" placeholder="United Kingdom" className={input} />
            <datalist id="autopilot-countries">{COUNTRY_NAMES.map(n => <option key={n} value={n} />)}</datalist>
          </div>
          <div className="lg:col-span-2">
            <label className={label}>Towns (several at once, with commas between)</label>
            <input value={towns} onChange={e => setTowns(e.target.value)} placeholder="Leeds, York, Sheffield" className={input} />
          </div>
          <div>
            <label className={label}>Distance around each town (km)</label>
            <input type="number" min={1} max={50} value={radiusKm} onChange={e => setRadiusKm(e.target.value)} className={input} />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <button onClick={addPlaces} disabled={busy || combos === 0 || combos > MOST_AT_ONCE || !country.trim()} className={primaryButton}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {combos > 0 ? `Add ${combos} ${combos === 1 ? 'place' : 'places'}` : 'Add places'}
          </button>
          {combos > MOST_AT_ONCE && <span className="text-sm text-amber-200">At most {MOST_AT_ONCE} at once. Pick fewer kinds or towns.</span>}
          {note && <span className="text-sm text-white/70">{note}</span>}
          {error && <span className="text-sm text-red-300">{error}</span>}
        </div>
        <p className="text-xs text-white/40 mt-3">Companies in Germany and Austria are found but never emailed.</p>
      </div>

      {/* The list */}
      <div className={panel}>
        <div className="p-4 sm:px-6 border-b border-white/10">
          <h2 className="text-base font-semibold text-white">Places on the list <span className="text-white/40 text-sm font-normal">({settings.places.length})</span></h2>
        </div>
        {settings.places.length === 0 ? (
          <p className="p-8 text-center text-sm text-white/40">No places yet.</p>
        ) : (
          <ul className="divide-y divide-white/[0.06] max-h-[28rem] overflow-y-auto">
            {settings.places.map(p => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block text-white">{typeLabel(p.businessType)} in {p.town}, {p.country} <span className="text-white/40">({p.radiusKm} km)</span></span>
                  <span className="block text-xs text-white/40">
                    {p.lastRunAt ? `Last searched ${when(p.lastRunAt)}. ` : 'Not searched yet. '}
                    {p.lastNote} {p.dueAt ? `Next: ${when(p.dueAt)}.` : ''}
                  </span>
                </span>
                <button onClick={() => removePlace(p.id)} disabled={busy} className={`${plainButton} !p-2`} aria-label="Remove place"><Trash2 className="w-4 h-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
