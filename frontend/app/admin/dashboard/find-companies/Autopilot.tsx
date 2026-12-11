'use client';

import { useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { Loader2 } from 'lucide-react';
import type { FinderSettings } from './EmailSettings';
import { apiMessage, chip, COUNTRY_NAMES, input, label, Option, plainButton, primaryButton } from './shared';

const MOST_AT_ONCE = 60;
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

/**
 * Autopilot: pick the kinds of business and the towns once, turn it on, and
 * it finds the companies, reads their websites and emails them at the best
 * time, with one follow-up. Off until the admin turns it on.
 */
export default function Autopilot({ settings, types, onChanged }: { settings: FinderSettings; types: Option[]; onChanged: () => void }) {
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
      return `Autopilot is off. ${n} ${n === 1 ? 'company' : 'companies'} went back to the list below.`;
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

  return (
    <div className={`rounded-[20px] border p-4 sm:p-5 mb-4 ${on ? 'border-[#3d8547] bg-[#22301f]/40' : 'border-[#3a372f] bg-[#201f1a]/60'}`}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-medium text-[#f6f4ee]">Autopilot: {on ? 'on' : 'off'}</h2>
          <p className="text-[13px] text-[#e2ded2] mt-0.5">
            It finds companies in your places, reads their websites, and emails each one at its best time (Tuesday to Thursday, 9 to 12 their time). One follow-up {settings.followUpDays} days later.
          </p>
        </div>
        <button onClick={toggle} disabled={busy} className={on ? plainButton : primaryButton}>
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {on ? 'Turn off' : 'Turn on'}
        </button>
      </div>

      <p className="text-[13px] text-[#e2ded2] mt-3 mb-2">
        <span className="font-semibold text-[#f6f4ee]">{settings.places.length}</span> {settings.places.length === 1 ? 'place' : 'places'} on the list · each one is searched again every two weeks
        {note && <span className="text-[#8fd18c]"> · {note}</span>}
        {error && <span className="text-[#e0705f]"> · {error}</span>}
      </p>

      {settings.places.length > 0 && (
        <ul className="space-y-1.5 mb-4 max-h-[26rem] overflow-y-auto pr-1">
          {settings.places.map(p => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 bg-[#201f1a] border border-[#3a372f] rounded-xl text-[13.5px]">
              <span className="min-w-0">
                <span className="font-semibold text-[#f6f4ee]">{p.town}, {p.country}</span>
                <span className="text-[#b3ae9f] ml-2.5">
                  {typeLabel(p.businessType)} · {p.radiusKm} km · {p.lastRunAt ? `searched ${day(p.lastRunAt)}: ${p.lastNote || 'done'}` : 'not searched yet'}{p.dueAt && p.lastRunAt ? ` · again ${day(p.dueAt)}` : ''}
                </span>
              </span>
              <button onClick={() => removePlace(p.id)} disabled={busy} className={plainButton}>Remove</button>
            </li>
          ))}
        </ul>
      )}

      <label className={label}>Kinds of business (pick one or more)</label>
      <div className="flex flex-wrap gap-2 mb-3">
        {types.map(t => (
          <button key={t.id} onClick={() => setPicked(p => (p.includes(t.id) ? p.filter(x => x !== t.id) : [...p, t.id]))} className={chip(picked.includes(t.id))}>{t.label}</button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.4fr_2fr_0.7fr_auto] gap-3 items-end">
        <div>
          <label className={label}>Country</label>
          <input value={country} onChange={e => setCountry(e.target.value)} list="autopilot-countries" placeholder="United Kingdom" className={input} />
          <datalist id="autopilot-countries">{COUNTRY_NAMES.map(n => <option key={n} value={n} />)}</datalist>
        </div>
        <div>
          <label className={label}>Towns (several at once, with commas)</label>
          <input value={towns} onChange={e => setTowns(e.target.value)} placeholder="Leeds, York, Sheffield" className={input} />
        </div>
        <div>
          <label className={label}>Around (km)</label>
          <input type="number" min={1} max={50} value={radiusKm} onChange={e => setRadiusKm(e.target.value)} className={input} />
        </div>
        <button onClick={addPlaces} disabled={busy || combos === 0 || combos > MOST_AT_ONCE || !country.trim()} className={`${primaryButton} !h-10 !px-4`}>
          {combos > 1 ? `Add ${combos} places` : 'Add place'}
        </button>
      </div>
      {combos > MOST_AT_ONCE && <p className="text-[13px] text-[#e0705f] mt-2">At most {MOST_AT_ONCE} at once. Pick fewer kinds or towns.</p>}
      <p className="text-xs text-[#b3ae9f] mt-3">Companies in Germany and Austria are found but never emailed. Companies without an email address stay in the list below, to call by hand.</p>
    </div>
  );
}
