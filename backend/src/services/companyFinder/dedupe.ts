import { FoundCompany } from './types';

// Hosts where many unrelated businesses share one domain. For these the path
// identifies the business, so "facebook.com/joes-garage" is the key, not "facebook.com".
const SHARED_HOSTS = [
  'facebook.com', 'fb.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'tiktok.com', 'youtube.com',
  'linktr.ee', 'sites.google.com', 'business.site', 'goo.gl', 'g.page', 'bit.ly', 'yelp.com', 'tripadvisor.com',
  'booking.com', 'wixsite.com', 'wordpress.com', 'blogspot.com', 'weebly.com', 'squarespace.com', 'godaddysites.com',
  'webnode.page', 'jimdofree.com', 'carrd.co', 'yellowpages.com', 'yell.com', 'treatwell.co.uk', 'fresha.com',
];

const LEGAL_WORDS = /\b(ltd|limited|llc|llp|inc|incorporated|corp|corporation|co|company|plc|gmbh|bv|nv|sarl|sas|srl|pty|pvt|pllc|pc|the)\b/g;

const plain = (text: string) =>
  (text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ');

/** Key for the "same website" rule. Empty when the website is missing or unusable. */
export function domainKey(website: string): string {
  const raw = (website || '').trim();
  if (!raw) return '';
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return '';
  }
  if (!/^https?:$/.test(url.protocol)) return '';
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (!host.includes('.')) return '';
  const shared = SHARED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  if (!shared) return host;
  // Subdomain sites (joes.wixsite.com) are already unique per business.
  const path = url.pathname.toLowerCase().replace(/\/+$/, '').replace(/^\/+/, '');
  if (!path) return SHARED_HOSTS.includes(host) ? '' : host;
  return `${host}/${path.split('/').slice(0, 2).join('/')}`;
}

/** Key for the "same phone" rule: country plus the last nine digits, so "+44 20 7946 0000" equals "020 7946 0000". */
export function phoneKey(phone: string, countryCode: string): string {
  const digits = (phone || '').split(/[;,/]/)[0].replace(/\D/g, '');
  if (digits.length < 7) return '';
  return `${(countryCode || '').toLowerCase()}:${digits.slice(-9)}`;
}

/** Key for the "same name in the same town" rule. */
export function nameTownKey(name: string, town: string): string {
  const n = plain(name).replace(LEGAL_WORDS, ' ').replace(/[^a-z0-9]+/g, '');
  const t = plain(town).replace(/[^a-z0-9]+/g, '');
  if (!n || !t) return '';
  return `${n}|${t}`;
}

export interface DedupeKeys {
  domainKey: string;
  phoneKey: string;
  nameKey: string;
}

export const keysFor = (c: Pick<FoundCompany, 'website' | 'phone' | 'countryCode' | 'name' | 'town'>): DedupeKeys => ({
  domainKey: domainKey(c.website),
  phoneKey: phoneKey(c.phone, c.countryCode),
  nameKey: nameTownKey(c.name, c.town),
});

/**
 * Picks the existing row that is the same company, or null.
 * Rule: same website domain. If one side has no website: same phone, then same name plus town.
 * Two rows that both have a website but on different domains are never the same company.
 */
export function pickMatch<T extends DedupeKeys>(candidates: T[], keys: DedupeKeys): T | null {
  let pool = candidates;
  if (keys.domainKey) {
    const sameDomain = candidates.find((c) => c.domainKey === keys.domainKey);
    if (sameDomain) return sameDomain;
    pool = candidates.filter((c) => !c.domainKey);
  }
  return (
    (keys.phoneKey && pool.find((c) => c.phoneKey === keys.phoneKey)) ||
    (keys.nameKey && pool.find((c) => c.nameKey === keys.nameKey)) ||
    null
  );
}
