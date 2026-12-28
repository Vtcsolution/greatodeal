/**
 * Picks the one address worth writing to from everything found on a company's
 * website. Returns '' when nothing is good enough: a wrong address is worse
 * than none, and a company with no email goes to the "call or WhatsApp" list.
 */

const NOT_AN_EMAIL_ENDING = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico|css|js|json|woff2?|ttf|eot|mp4|webm|pdf)$/i;
const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|bounces?|abuse|unsubscribe)/i;
const PLACEHOLDER_LOCAL = new Set(['name', 'email', 'user', 'you', 'yourname', 'youremail', 'your-email', 'username', 'test', 'example', 'john.doe', 'johndoe', 'jane.doe', 'firstname.lastname', 'xxx']);

// Website builders, hosting, error trackers and placeholder domains: never the company itself.
const NOT_THE_COMPANY = [
  'wix.com', 'wixpress.com', 'squarespace.com', 'weebly.com', 'godaddy.com', 'shopify.com', 'wordpress.com', 'wordpress.org',
  'webflow.io', 'webflow.com', 'jimdo.com', 'sentry.io', 'example.com', 'example.org', 'example.net', 'domain.com', 'email.com',
  'yourdomain.com', 'mysite.com', 'website.com', 'company.com', 'google.com', 'schema.org', 'w3.org', 'cloudflare.com',
  'gstatic.com', 'facebook.com', 'instagram.com', 'godaddysites.com', 'ionos.com', '1and1.com', 'site123.com', 'duda.co',
];

const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.co.uk', 'msn.com', 'yahoo.com',
  'yahoo.co.uk', 'ymail.com', 'icloud.com', 'me.com', 'aol.com', 'gmx.com', 'gmx.net', 'proton.me', 'protonmail.com', 'mail.com',
  'btinternet.com', 'sky.com', 'zoho.com', 'yandex.com',
]);

export const isFreeMailDomain = (domain: string) => FREE_MAIL.has(domain.toLowerCase());

const GENERAL_INBOX = new Set([
  'info', 'hello', 'contact', 'contactus', 'enquiries', 'enquiry', 'inquiries', 'inquiry', 'office', 'reception', 'admin', 'mail',
  'sales', 'bookings', 'booking', 'reservations', 'support', 'team', 'hi', 'welcome', 'help', 'appointments', 'frontdesk',
]);

// Addresses that sit inside many websites but belong to someone else: font and theme authors
// (in the licence text of web fonts), and made-up examples.
const NOT_THE_COMPANY_ADDRESS = new Set([
  'impallari@gmail.com', 'info@impallari.com', // web-font author: in the licence text of fonts on many sites
  'mail@yourname.com', 'your@email.com', 'email@yoursite.com', 'name@yourdomain.com',
]);

const endsWithDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** "www.smith-dental.example" -> "smith-dental.example" */
export function siteDomainOf(website: string): string {
  try {
    const url = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Tidies one raw match. Returns '' when it is not a usable address at all. */
export function cleanEmail(raw: string): string {
  let email = raw.trim().toLowerCase();
  try {
    email = decodeURIComponent(email);
  } catch {
    // keep as is
  }
  email = email.replace(/^mailto:/, '').split('?')[0].trim();
  // Leftovers of escaped HTML in front of an address, e.g. "u003einfo@..."
  email = email.replace(/^(u00[0-9a-f]{2})+/, '').replace(/^[^a-z0-9]+/, '').replace(/[^a-z0-9]+$/, '');
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) return '';
  if (NOT_AN_EMAIL_ENDING.test(email)) return ''; // "logo@2x.png"
  return email;
}

function score(email: string, siteDomain: string): number {
  const [local, domain] = email.split('@');
  if (NO_REPLY.test(local)) return 0;
  if (PLACEHOLDER_LOCAL.has(local)) return 0;
  if (NOT_THE_COMPANY_ADDRESS.has(email)) return 0;
  if (/^\d+$/.test(local) && FREE_MAIL.has(domain)) return 0; // "1234@gmail.com"
  if (/^[a-f0-9]{20,}$/.test(local)) return 0; // tracking hashes
  if (NOT_THE_COMPANY.some((d) => endsWithDomain(domain, d))) return 0;

  const ownDomain = !!siteDomain && (endsWithDomain(domain, siteDomain) || endsWithDomain(siteDomain, domain));
  let points: number;
  if (ownDomain) points = 100;
  else if (FREE_MAIL.has(domain)) points = 50;
  else return 0; // some other company's domain: most often the web agency that built the site

  if (GENERAL_INBOX.has(local)) points += 20;
  return points;
}

/** The best address among `found` for the company whose website is `website`, or ''. */
export function pickEmail(found: string[], website: string): string {
  const siteDomain = siteDomainOf(website);
  let best = '';
  let bestScore = 0;
  for (const raw of found) {
    const email = cleanEmail(raw);
    if (!email) continue;
    const s = score(email, siteDomain);
    if (s > bestScore) {
      best = email;
      bestScore = s;
    }
  }
  return best;
}
