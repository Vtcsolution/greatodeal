'use client';

import { companyFinderApi } from '@/lib/api';
import { Loader2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import { BEST_COUNTRIES, BEST_PLACES, BestPlace } from './bestPlaces';
import type { FinderSettings } from './EmailSettings';
import PlacePicker, { PlaceValue, townWithState } from './PlacePicker';
import { apiMessage, clock, Counts, input, label, Option, panel, plainButton, primaryButton, RADIUS_CHOICES } from './shared';

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const placeTown = (p: BestPlace) => (p.state ? `${p.town}, ${p.state}` : p.town);

interface Props {
  settings: FinderSettings;
  types: Option[];
  counts: Counts | null;
  onChanged: () => void;
  onFill: (place: BestPlace) => void;
}

/**
 * Autopilot: pick the kinds of business and the places once, turn it on, and
 * it finds the companies, reads their websites and emails them at their best
 * time, with one follow-up. Off until the admin turns it on.
 */
export default function Autopilot({ settings, types, counts, onChanged, onFill }: Props) {
  const [kind, setKind] = useState('');
  const picked = kind ? [kind] : types.map(t => t.id);
  const [place, setPlace] = useState<PlaceValue>({ country: '', state: '', town: '' });
  const [radiusKm, setRadiusKm] = useState(25);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const on = settings.autopilotOn;
  const typeLabel = (id: string) => types.find(t => t.id === id)?.label || id;
  const has = (p: BestPlace) => settings.places.some(x => x.businessType === p.type && x.town.toLowerCase() === placeTown(p).toLowerCase() && x.country.toLowerCase() === p.country.toLowerCase());
  const missing = BEST_PLACES.filter(p => !has(p));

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
    if (turnOn && !window.confirm('Turn autopilot on? It will search the places on the list and email the companies it finds, at their best time, without asking you each time.')) return;
    run(async () => {
      const res = await companyFinderApi.setAutopilot(turnOn);
      if (turnOn) return 'Autopilot is on.';
      const n = res.data.data.returned as number;
      return `Autopilot is off. ${n} ${n === 1 ? 'company' : 'companies'} went back to the list below.`;
    });
  };

  const addMany = (list: Array<{ businessType: string; country: string; town: string; radiusKm: number }>) => run(async () => {
    let added = 0;
    let already = 0;
    let failed = '';
    for (const item of list) {
      try {
        await companyFinderApi.addPlace(item);
        added += 1;
      } catch (err) {
        const message = apiMessage(err, 'could not be added');
        if (/already/i.test(message)) already += 1;
        else failed = message;
      }
    }
    return `${added} added.${already ? ` ${already} already on the list.` : ''}${failed ? ` Some were not added: ${failed}` : ''}`;
  });

  const addPicked = () => addMany(picked.map(businessType => ({ businessType, country: place.country, town: townWithState(place), radiusKm })));
  const addBest = (list: BestPlace[]) => addMany(list.map(p => ({ businessType: p.type, country: p.country, town: placeTown(p), radiusKm: p.km || 25 })));

  return (
    <>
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
          {counts && (
            <>
              <span className="font-semibold text-[#f6f4ee]">{counts.autopilotWaiting}</span> waiting for their best time{counts.nextSendAt ? ` (next ${clock(counts.nextSendAt)} your time)` : ''} ·{' '}
              <span className="font-semibold text-[#f6f4ee]">{counts.sentToday}</span> sent today · <span className="font-semibold text-[#f6f4ee]">{counts.emailed}</span> sent in all ·{' '}
            </>
          )}
          <span className="font-semibold text-[#f6f4ee]">{settings.places.length}</span> {settings.places.length === 1 ? 'place' : 'places'}
          {note && <span className="text-[#8fd18c]"> · {note}</span>}
          {error && <span className="text-[#e0705f]"> · {error}</span>}
        </p>

        {settings.places.length > 0 && (
          <ul className="space-y-1.5 mb-4">
            {settings.places.map(p => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 bg-[#201f1a] border border-[#3a372f] rounded-xl text-[13.5px]">
                <span className="min-w-0">
                  <span className="font-semibold text-[#f6f4ee]">{p.town}, {p.country}</span>
                  <span className="text-[#b3ae9f] ml-2.5">
                    {typeLabel(p.businessType)} · {p.radiusKm} km · {p.lastRunAt ? `searched ${day(p.lastRunAt)}: ${p.lastNote || 'done'}` : p.lastNote || 'not searched yet'}{p.dueAt && p.lastRunAt ? ` · again ${day(p.dueAt)}` : ''}
                  </span>
                </span>
                <span className="flex gap-2">
                  <button onClick={() => run(async () => { await companyFinderApi.searchPlaceAgain(p.id); return on ? 'It will be searched in the next few minutes.' : 'It will be searched once autopilot is on.'; })} disabled={busy} className={plainButton}>Search again</button>
                  <button onClick={() => run(async () => { await companyFinderApi.removePlace(p.id); return 'Removed.'; })} disabled={busy} className={plainButton}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.2fr_1.2fr_1.2fr_0.7fr_auto] gap-3 items-end">
          <PlacePicker value={place} onChange={setPlace} />
          <div>
            <label className={label}>Kind of business</label>
            <select value={kind} onChange={e => setKind(e.target.value)} className={input}>
              <option value="">All kinds</option>
              {types.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className={label}>Around</label>
            <select value={radiusKm} onChange={e => setRadiusKm(Number(e.target.value))} className={input}>
              {RADIUS_CHOICES.map(km => <option key={km} value={km}>{km} km</option>)}
            </select>
          </div>
          <button onClick={addPicked} disabled={busy || picked.length === 0 || !place.country || !place.town.trim()} className={`${primaryButton} !h-10 !px-4`}>
            Add place
          </button>
        </div>
        <p className="text-xs text-[#b3ae9f] mt-3">Each place is searched again every two weeks. Companies in Germany and Austria are found but never emailed.</p>
      </div>

      <details className={`${panel} mb-4`}>
        <summary className="px-4 py-3 text-[15px] font-semibold text-[#f6f4ee] cursor-pointer select-none">
          Best countries, kinds of business, cities and areas ({BEST_PLACES.length}): <span className="font-normal text-[#e2ded2]">one click fills Find companies or adds to Autopilot</span>
        </summary>
        <div className="px-4 pb-4">
          <div className="flex flex-wrap items-center gap-3 mb-3 text-[13px] text-[#e2ded2]">
            <button onClick={() => addBest(missing)} disabled={busy || missing.length === 0} className={missing.length === 0 ? plainButton : primaryButton}>
              {missing.length === 0 ? 'All are in Autopilot' : `Add all ${missing.length} to Autopilot`}
            </button>
            Then press Turn on in the Autopilot box. Emails go at each company's own best time. These are a starting guess: keep the ones that get opens and replies.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13.5px]">
              <thead>
                <tr className="text-left text-[11.5px] font-semibold tracking-wide text-[#8c8779] uppercase">
                  <th className="py-1.5 pr-3">City or area</th><th className="py-1.5 pr-3">Kind of business</th><th className="py-1.5 pr-3">Why</th><th />
                </tr>
              </thead>
              <tbody>
                {BEST_COUNTRIES.map(c => (
                  <Fragment key={c.country}>
                    <tr className="border-t border-[#3a372f]">
                      <td colSpan={4} className="pt-4 pb-2">
                        <span className="text-[15px] font-semibold text-[#f6f4ee]">{c.country}</span>
                        <span className="text-[#b3ae9f] ml-2.5">{c.why}</span>
                        <span className="block text-[#e2ded2] mt-0.5">Best kinds: {c.kinds.map(typeLabel).join(', ')}</span>
                      </td>
                    </tr>
                    {BEST_PLACES.filter(p => p.country === c.country).map(p => (
                      <tr key={`${p.town}-${p.type}`} className="border-t border-[#3a372f]/60">
                        <td className="py-2 pr-3"><span className="font-semibold text-[#f6f4ee]">{p.town}</span><span className="block text-xs text-[#b3ae9f]">{[p.state, `${p.km || 25} km`].filter(Boolean).join(' · ')}</span></td>
                        <td className="py-2 pr-3 text-[#e2ded2]">{typeLabel(p.type)}</td>
                        <td className="py-2 pr-3 text-[#b3ae9f]">{p.why}</td>
                        <td className="py-2 text-right whitespace-nowrap">
                          <button onClick={() => onFill(p)} className={`${plainButton} mr-2`}>Fill Find companies</button>
                          {has(p)
                            ? <span className="inline-flex items-center h-8 px-3 text-[13px] text-[#8fd18c]">In Autopilot</span>
                            : <button onClick={() => addBest([p])} disabled={busy} className={plainButton}>Add to Autopilot</button>}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </>
  );
}
