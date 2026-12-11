'use client';

import { useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { Bot, ChevronDown, ChevronUp, Loader2, Plus, Trash2 } from 'lucide-react';
import type { FinderSettings } from './EmailSettings';
import { apiMessage, Option, panel, plainButton, when } from './shared';

interface PlaceForm {
  businessType: string;
  country: string;
  town: string;
  radiusKm: string;
}

/**
 * Autopilot: one switch, off until the admin turns it on, and the list of
 * places it works through. A place is added from the search form above.
 */
export default function Autopilot({ settings, types, form, onChanged }: { settings: FinderSettings; types: Option[]; form: PlaceForm; onChanged: () => void }) {
  const [open, setOpen] = useState(settings.autopilotOn);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const typeLabel = (id: string) => types.find((t) => t.id === id)?.label || id;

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
    const turnOn = !settings.autopilotOn;
    if (turnOn && !window.confirm('Turn autopilot on? It will search the places on the list and email the companies it finds, at the best time, without asking you each time.')) return;
    run(async () => {
      const res = await companyFinderApi.setAutopilot(turnOn);
      if (turnOn) return 'Autopilot is on.';
      const n = res.data.data.returned as number;
      return `Autopilot is off. ${n} ${n === 1 ? 'company' : 'companies'} went back to "To send".`;
    });
  };

  const addPlace = () => run(async () => {
    await companyFinderApi.addPlace({ businessType: form.businessType, country: form.country.trim(), town: form.town.trim(), radiusKm: Number(form.radiusKm) });
    return 'Place added.';
  });

  const removePlace = (id: string) => run(async () => {
    await companyFinderApi.removePlace(id);
    return 'Place removed.';
  });

  return (
    <div className={`${panel} mb-6`}>
      <div className="flex items-center justify-between p-4 sm:p-6 gap-4">
        <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-3 text-left min-w-0">
          <Bot className={`w-5 h-5 shrink-0 ${settings.autopilotOn ? 'text-[#6EE7B7]' : 'text-white/40'}`} />
          <span className="min-w-0">
            <span className="block text-base font-semibold text-white">Autopilot: {settings.autopilotOn ? 'on' : 'off'}</span>
            <span className="block text-xs text-white/40">
              Searches the places below on its own, reads the websites and emails ready companies at the best time, with one follow-up. Each place is searched again every two weeks.
            </span>
          </span>
          {open ? <ChevronUp className="w-5 h-5 text-white/40 shrink-0" /> : <ChevronDown className="w-5 h-5 text-white/40 shrink-0" />}
        </button>
        <button
          onClick={toggle}
          disabled={busy}
          role="switch"
          aria-checked={settings.autopilotOn}
          aria-label="Autopilot"
          className={`relative w-12 h-7 rounded-full shrink-0 transition-colors disabled:opacity-50 ${settings.autopilotOn ? 'bg-[#6EE7B7]' : 'bg-white/15'}`}
        >
          <span className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white transition-transform ${settings.autopilotOn ? 'translate-x-5' : ''}`} />
        </button>
      </div>

      {open && (
        <div className="px-4 sm:px-6 pb-6">
          {settings.places.length === 0 ? (
            <p className="text-sm text-white/40 mb-4">No places yet. Fill in the search form above, then add it here.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06] border border-white/10 rounded-xl mb-4">
              {settings.places.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="block text-white">{typeLabel(p.businessType)} in {p.town}, {p.country} <span className="text-white/40">({p.radiusKm} km)</span></span>
                    <span className="block text-xs text-white/40">
                      {p.lastRunAt ? `Last searched ${when(p.lastRunAt)}. ` : 'Not searched yet. '}
                      {p.lastNote} {p.dueAt ? `Next: ${when(p.dueAt)}.` : ''}
                    </span>
                  </span>
                  <button onClick={() => removePlace(p.id)} disabled={busy} className="text-white/40 hover:text-red-400 shrink-0" aria-label="Remove place"><Trash2 className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <button onClick={addPlace} disabled={busy || !form.businessType || !form.town.trim() || !form.country.trim()} className={plainButton}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Add the place from the search form
            </button>
            {note && <span className="text-sm text-white/70">{note}</span>}
            {error && <span className="text-sm text-red-300">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
