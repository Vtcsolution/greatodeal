/**
 * Countries, their states or regions, and the towns in each, for the pickers
 * on the Find companies page. The lists come with the "country-state-city"
 * package and are read from the server's own disk: nothing is fetched.
 */

/* eslint-disable @typescript-eslint/no-var-requires */
let lib: any = null;
const data = () => {
  if (!lib) lib = require('country-state-city');
  return lib;
};

export interface GeoCountry { code: string; name: string }
export interface GeoState { code: string; name: string }

let countries: GeoCountry[] | null = null;

export function listCountries(): GeoCountry[] {
  if (!countries) {
    countries = (data().Country.getAllCountries() as any[])
      .map((c) => ({ code: String(c.isoCode), name: String(c.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  return countries;
}

const validCode = (code: string) => /^[A-Za-z0-9-]{1,10}$/.test(code);

export function listStates(countryCode: string): GeoState[] {
  if (!validCode(countryCode)) return [];
  return (data().State.getStatesOfCountry(countryCode.toUpperCase()) as any[])
    .map((s) => ({ code: String(s.isoCode), name: String(s.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function listCities(countryCode: string, stateCode: string): string[] {
  if (!validCode(countryCode) || !validCode(stateCode)) return [];
  const names = (data().City.getCitiesOfState(countryCode.toUpperCase(), stateCode.toUpperCase()) as any[]).map((c) => String(c.name));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
