/** Country rules for outreach: who must never be cold-emailed, and local time zones. */

const NO_COLD_EMAIL_CODES = new Set(['de', 'at']);
const NO_COLD_EMAIL_NAMES = /^(germany|deutschland|federal republic of germany|austria|österreich|oesterreich)$/i;
const NO_COLD_EMAIL_TLD = /\.(de|at)$/i;

/**
 * Germany and Austria: cold email to businesses needs prior consent there, so
 * these companies are never emailed. Checked on the country, and also on the
 * website and email endings, in case the country field is wrong or empty.
 */
export function isNoColdEmailCountry(c: { country: string; countryCode: string; domainKey: string; email: string }): boolean {
  if (NO_COLD_EMAIL_CODES.has((c.countryCode || '').trim().toLowerCase())) return true;
  if (NO_COLD_EMAIL_NAMES.test((c.country || '').trim())) return true;
  const domain = (c.domainKey || '').split('/')[0];
  if (NO_COLD_EMAIL_TLD.test(domain)) return true;
  if (NO_COLD_EMAIL_TLD.test((c.email || '').trim())) return true;
  return false;
}

// One zone per country. Countries with several zones are refined by longitude below.
const ZONES: Record<string, string> = {
  gb: 'Europe/London', ie: 'Europe/Dublin', pt: 'Europe/Lisbon', es: 'Europe/Madrid', fr: 'Europe/Paris', be: 'Europe/Brussels',
  nl: 'Europe/Amsterdam', lu: 'Europe/Luxembourg', ch: 'Europe/Zurich', it: 'Europe/Rome', de: 'Europe/Berlin', at: 'Europe/Vienna',
  dk: 'Europe/Copenhagen', no: 'Europe/Oslo', se: 'Europe/Stockholm', fi: 'Europe/Helsinki', is: 'Atlantic/Reykjavik',
  pl: 'Europe/Warsaw', cz: 'Europe/Prague', sk: 'Europe/Bratislava', hu: 'Europe/Budapest', ro: 'Europe/Bucharest',
  bg: 'Europe/Sofia', gr: 'Europe/Athens', hr: 'Europe/Zagreb', si: 'Europe/Ljubljana', rs: 'Europe/Belgrade',
  ee: 'Europe/Tallinn', lv: 'Europe/Riga', lt: 'Europe/Vilnius', ua: 'Europe/Kyiv', tr: 'Europe/Istanbul', cy: 'Asia/Nicosia',
  mt: 'Europe/Malta', us: 'America/New_York', ca: 'America/Toronto', mx: 'America/Mexico_City', br: 'America/Sao_Paulo',
  ar: 'America/Argentina/Buenos_Aires', cl: 'America/Santiago', co: 'America/Bogota', pe: 'America/Lima',
  ae: 'Asia/Dubai', sa: 'Asia/Riyadh', qa: 'Asia/Qatar', kw: 'Asia/Kuwait', bh: 'Asia/Bahrain', om: 'Asia/Muscat',
  il: 'Asia/Jerusalem', jo: 'Asia/Amman', eg: 'Africa/Cairo', ma: 'Africa/Casablanca', za: 'Africa/Johannesburg',
  ng: 'Africa/Lagos', ke: 'Africa/Nairobi', gh: 'Africa/Accra', pk: 'Asia/Karachi', in: 'Asia/Kolkata', bd: 'Asia/Dhaka',
  lk: 'Asia/Colombo', np: 'Asia/Kathmandu', sg: 'Asia/Singapore', my: 'Asia/Kuala_Lumpur', th: 'Asia/Bangkok',
  vn: 'Asia/Ho_Chi_Minh', id: 'Asia/Jakarta', ph: 'Asia/Manila', hk: 'Asia/Hong_Kong', cn: 'Asia/Shanghai', tw: 'Asia/Taipei',
  jp: 'Asia/Tokyo', kr: 'Asia/Seoul', au: 'Australia/Sydney', nz: 'Pacific/Auckland', ru: 'Europe/Moscow',
};

/**
 * The company's own time zone, from its country and (for wide countries) the
 * longitude of the town that was searched. Rough at zone borders; unknown
 * countries fall back to UTC.
 */
export function timeZoneFor(countryCode: string, lon?: number | null): string {
  const code = (countryCode || '').trim().toLowerCase();
  const hasLon = typeof lon === 'number' && Number.isFinite(lon);
  if (code === 'us' && hasLon) {
    if (lon! < -154) return 'Pacific/Honolulu';
    if (lon! < -130) return 'America/Anchorage';
    if (lon! < -114.5) return 'America/Los_Angeles';
    if (lon! < -102) return 'America/Denver';
    if (lon! < -86.5) return 'America/Chicago';
    return 'America/New_York';
  }
  if (code === 'ca' && hasLon) {
    if (lon! < -120) return 'America/Vancouver';
    if (lon! < -102) return 'America/Edmonton';
    if (lon! < -90) return 'America/Winnipeg';
    if (lon! < -67) return 'America/Toronto';
    return 'America/Halifax';
  }
  if (code === 'au' && hasLon) {
    if (lon! < 129) return 'Australia/Perth';
    if (lon! < 141) return 'Australia/Adelaide';
    return 'Australia/Sydney';
  }
  return ZONES[code] || 'Etc/UTC';
}
