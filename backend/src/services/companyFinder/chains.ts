import { FoundCompany } from './types';

// Big chains and franchises. Matched on the start of the cleaned name, so
// "McDonald's Leeds Central" is caught too.
const KNOWN_CHAINS = [
  'mcdonalds', 'burgerking', 'kfc', 'subway', 'starbucks', 'dominos', 'pizzahut', 'papajohns', 'nandos', 'costacoffee',
  'pretamanger', 'greggs', 'tacobell', 'wendys', 'dunkin', 'chipotle', 'fiveguys', 'wagamama', 'pizzaexpress', 'timhortons',
  'hilton', 'marriott', 'hyatt', 'holidayinn', 'ibis', 'novotel', 'mercure', 'premierinn', 'travelodge', 'bestwestern',
  'radisson', 'sheraton', 'ramada', 'daysinn', 'hamptoninn', 'hamptonbyhilton', 'motel6', 'super8', 'wyndham', 'accor',
  'puregym', 'thegymgroup', 'planetfitness', 'anytimefitness', 'snapfitness', 'f45', 'orangetheory', 'goldsgym', 'basicfit',
  'virginactive', 'davidlloyd', 'fitnessfirst', 'crunchfitness', 'lafitness', '24hourfitness', 'curves',
  'remax', 'century21', 'kellerwilliams', 'coldwellbanker', 'sothebys', 'savills', 'knightfrank', 'foxtons', 'purplebricks',
  'engelvolkers', 'berkshirehathaway', 'compass', 'exprealty', 'connells', 'countrywide',
  'kwikfit', 'midas', 'jiffylube', 'halfords', 'pepboys', 'meineke', 'firestone', 'goodyear', 'atu', 'carglass', 'autoglass',
  'europcar', 'hertz', 'avis', 'enterpriserentacar', 'sixt', 'carmax', 'arnoldclark', 'evanshalshaw', 'pendragon',
  'supercuts', 'greatclips', 'toniandguy', 'toniguy', 'regissalon', 'sportclips', 'fantasticsams', 'rush', 'europeanwaxcenter',
  'aspendental', 'mydentist', 'bupa', 'specsavers', 'visionexpress', 'boots', 'cvs', 'walgreens', 'spirehealthcare', 'nuffieldhealth',
  'mrrooter', 'rotorooter', 'servpro', 'mollymaid', 'merrymaids', 'mrelectric', 'dynorod', 'britishgas', 'homeserve',
  'irwinmitchell', 'slaterandgordon', 'morganandmorgan',
];

const clean = (name: string) =>
  (name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

export function isKnownChain(name: string): boolean {
  const n = clean(name);
  return !!n && KNOWN_CHAINS.some((chain) => n.startsWith(chain));
}

/**
 * Drops big chains and franchises: rows the source tags as a brand, names on the
 * known list, and any name that shows up at three or more different addresses in
 * one search (an independent business rarely has three branches in one area).
 */
export function dropChains(found: FoundCompany[]): { kept: FoundCompany[]; dropped: number } {
  const places = new Map<string, Set<string>>();
  for (const c of found) {
    const n = clean(c.name);
    if (!n) continue;
    if (!places.has(n)) places.set(n, new Set());
    places.get(n)!.add(clean(c.address) || `${c.source}:${c.sourceId}`);
  }
  const kept = found.filter((c) => {
    if (c.brand || isKnownChain(c.name)) return false;
    return (places.get(clean(c.name))?.size || 0) < 3;
  });
  return { kept, dropped: found.length - kept.length };
}
