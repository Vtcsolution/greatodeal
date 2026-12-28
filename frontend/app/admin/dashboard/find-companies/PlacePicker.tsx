'use client';

import { useEffect, useId, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { input, label } from './shared';

export interface PlaceValue {
  country: string; // name, for example "United Kingdom"
  state: string; // name, for example "England" ('' = whole country)
  town: string;
}

interface Named { code: string; name: string }

// The lists do not change, so each is asked for once.
const cache = new Map<string, Promise<any>>();
const ask = (key: string, params: { country?: string; state?: string }) => {
  if (!cache.has(key)) cache.set(key, companyFinderApi.geo(params).then(r => r.data.data).catch(err => { cache.delete(key); throw err; }));
  return cache.get(key)!;
};

/** The town as the search needs it: with its state, so "Springfield" lands in the right one. */
export const townWithState = (v: PlaceValue) => (v.state && v.town.trim() ? `${v.town.trim()}, ${v.state}` : v.town.trim());

/** Country, then its states or regions, then the towns in that state (or type any town). */
export default function PlacePicker({ value, onChange }: { value: PlaceValue; onChange: (next: PlaceValue) => void }) {
  const listId = useId();
  const [countries, setCountries] = useState<Named[]>([]);
  const [states, setStates] = useState<Named[]>([]);
  const [cities, setCities] = useState<string[]>([]);

  const countryCode = countries.find(c => c.name === value.country)?.code || '';
  const stateCode = states.find(s => s.name === value.state)?.code || '';

  useEffect(() => {
    ask('countries', {}).then(d => setCountries(d.countries)).catch(() => undefined);
  }, []);

  useEffect(() => {
    setStates([]);
    if (!countryCode) return;
    let live = true;
    ask(`s:${countryCode}`, { country: countryCode }).then(d => { if (live) setStates(d.states); }).catch(() => undefined);
    return () => { live = false; };
  }, [countryCode]);

  useEffect(() => {
    setCities([]);
    if (!countryCode || !stateCode) return;
    let live = true;
    ask(`c:${countryCode}:${stateCode}`, { country: countryCode, state: stateCode }).then(d => { if (live) setCities(d.cities); }).catch(() => undefined);
    return () => { live = false; };
  }, [countryCode, stateCode]);

  return (
    <>
      <div>
        <label className={label}>Country</label>
        <select value={value.country} onChange={e => onChange({ country: e.target.value, state: '', town: '' })} className={input}>
          <option value="">Choose a country</option>
          {countries.map(c => <option key={c.code} value={c.name}>{c.name}</option>)}
        </select>
      </div>
      <div>
        <label className={label}>State or region</label>
        <select value={value.state} onChange={e => onChange({ ...value, state: e.target.value, town: '' })} disabled={!countryCode} className={`${input} disabled:opacity-50`}>
          <option value="">Whole country</option>
          {states.map(s => <option key={s.code} value={s.name}>{s.name}</option>)}
        </select>
      </div>
      <div>
        <label className={label}>City or town</label>
        <input value={value.town} onChange={e => onChange({ ...value, town: e.target.value })} list={listId}
          placeholder={cities.length > 0 ? `Pick or type (${cities.length} towns)` : 'Type a town'} className={input} />
        <datalist id={listId}>{cities.map(c => <option key={c} value={c} />)}</datalist>
      </div>
    </>
  );
}
