/** Reads the useful facts out of one HTML page. Pure text work, no network. */

export interface Socials {
  facebook: string;
  instagram: string;
  linkedin: string;
  tiktok: string;
  youtube: string;
  x: string;
}

export interface Signals {
  liveChat: boolean;
  booking: boolean;
  whatsappButton: boolean;
  contactForm: boolean;
  /** WordPress, Wix, Shopify... or '' when not recognised. */
  platform: string;
}

export interface PageFacts {
  emails: string[];
  phone: string;
  whatsapp: string;
  socials: Socials;
  signals: Signals;
  /** The site's own name for itself (og:site_name or the title). */
  name: string;
  /** Same-site pages worth a second look: Contact first, then About. */
  morePages: string[];
}

export const emptySocials = (): Socials => ({ facebook: '', instagram: '', linkedin: '', tiktok: '', youtube: '', x: '' });
export const emptySignals = (): Signals => ({ liveChat: false, booking: false, whatsappButton: false, contactForm: false, platform: '' });

const decodeEntities = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');

const EMAIL_RX = /[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

const SOCIAL_RX: Record<keyof Socials, RegExp> = {
  facebook: /https?:\/\/(?:www\.|m\.)?facebook\.com\/(?!sharer|share\b|tr\b|plugins|dialog|login|policies|help|privacy)[a-z0-9._\-/%]+/i,
  instagram: /https?:\/\/(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore|accounts)[a-z0-9._]+/i,
  linkedin: /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in|school)\/[a-z0-9._\-%]+/i,
  tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@[a-z0-9._]+/i,
  youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:@|channel\/|c\/|user\/)[a-z0-9._\-]+/i,
  x: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?!intent|share\b|home\b|search|hashtag|i\/)[a-z0-9_]{1,15}(?![a-z0-9_])/i,
};

const LIVE_CHAT = /tawk\.to|intercom|crisp\.chat|js\.driftt?\.com|tidio|livechatinc|zdassets|zopim|usemessages\.com|olark|smartsupp|userlike|chatra|freshchat|chat-widget|livechat/i;
const BOOKING = /calendly\.com|acuityscheduling|simplybook|booksy\.com|fresha\.com|treatwell|opentable|resy\.com|thefork|setmore|squareup\.com\/appointments|mindbody|zocdoc|cloudbeds|siteminder|resdiary|sevenrooms|book(?:ing)?[\s-]?online|online[\s-]booking|book\s+(?:now|an?\s+appointment|a\s+table|a\s+room|your\s+stay)/i;
const WHATSAPP = /wa\.me\/|api\.whatsapp\.com\/send|whatsapp:\/\/send|web\.whatsapp\.com\/send/i;
const CONTACT_FORM = /<form[\s\S]{0,4000}?(?:<textarea|type=["']?email)|wpcf7|gform_wrapper|wpforms|hs-form|formspree|typeform\.com/i;

const PLATFORMS: Array<[string, RegExp]> = [
  ['WordPress', /wp-content|wp-includes/i],
  ['Wix', /wixstatic\.com|static\.parastorage\.com|_wixCssImports/i],
  ['Shopify', /cdn\.shopify\.com|myshopify\.com/i],
  ['Squarespace', /squarespace\.com|squarespace-cdn/i],
  ['Webflow', /webflow\.(?:com|io)|data-wf-site/i],
  ['Weebly', /weebly\.com|editmysite\.com/i],
  ['GoDaddy', /wsimg\.com|godaddysites/i],
  ['Jimdo', /jimdo|jimstatic/i],
  ['Joomla', /\/media\/jui\/|content="Joomla/i],
  ['Drupal', /drupal-settings-json|\/sites\/default\/files/i],
];

const CONTACT_PAGE = /contact|kontakt|contacto|contatti|get-in-touch|enquir|reach-us|nous-contacter/i;
const ABOUT_PAGE = /about|impressum|uber-uns|ueber-uns|qui-sommes|who-we-are|our-story|team/i;

function findMorePages(html: string, pageUrl: string): string[] {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }
  const contact: string[] = [];
  const about: string[] = [];
  const linkRx = /<a\b[^>]*?href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRx.exec(html)) && contact.length + about.length < 40) {
    const href = m[1].trim();
    if (/^(mailto:|tel:|javascript:|whatsapp:)/i.test(href)) continue;
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (url.hostname !== base.hostname || !/^https?:$/.test(url.protocol)) continue;
    if (/\.(pdf|jpe?g|png|gif|zip|docx?)$/i.test(url.pathname)) continue;
    url.hash = '';
    const clean = url.toString();
    if (clean === base.toString()) continue;
    // Judged by the last part of the path, so "/blog/contact-lenses-guide" style posts are less likely to match.
    const lastPart = url.pathname.replace(/\/+$/, '').split('/').pop() || '';
    const depth = url.pathname.split('/').filter(Boolean).length;
    const label = m[2].replace(/<[^>]+>/g, ' ').trim();
    const where = `${depth <= 2 ? lastPart : ''} ${label.length <= 30 ? label : ''}`;
    if (CONTACT_PAGE.test(where)) {
      if (!contact.includes(clean)) contact.push(clean);
    } else if (ABOUT_PAGE.test(where)) {
      if (!about.includes(clean)) about.push(clean);
    }
  }
  return [...contact, ...about].slice(0, 2);
}

export function extractFacts(html: string, pageUrl: string): PageFacts {
  const text = decodeEntities(html);

  const emails: string[] = [];
  const add = (e: string) => {
    const key = e.toLowerCase();
    if (!emails.includes(key)) emails.push(key);
  };
  // Addresses in mailto: links come first: they are the ones the company chose to show.
  for (const m of text.matchAll(/mailto:([^"'\s>?]+)/gi)) add(m[1]);
  for (const m of text.matchAll(EMAIL_RX)) add(m[0]);

  const tel = /href\s*=\s*["']tel:([^"']+)["']/i.exec(text);
  const wa = /(?:wa\.me\/|[?&]phone=)\+?(\d{7,15})/i.exec(text);

  const socials = emptySocials();
  for (const key of Object.keys(SOCIAL_RX) as Array<keyof Socials>) {
    const hit = SOCIAL_RX[key].exec(text);
    if (hit) socials[key] = hit[0].replace(/[/.]+$/, '');
  }

  const siteName = /<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i.exec(text)
    || /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:site_name["']/i.exec(text);
  const title = /<title[^>]*>([\s\S]{1,300}?)<\/title>/i.exec(text);
  const name = (siteName ? siteName[1] : title ? title[1].split(/\s[|–—-]\s/)[0] : '').replace(/\s+/g, ' ').trim().slice(0, 120);

  let phone = '';
  if (tel) {
    try {
      phone = decodeURIComponent(tel[1]);
    } catch {
      phone = tel[1];
    }
    phone = phone.replace(/[^\d+()\s-]/g, '').trim().slice(0, 30);
  }

  return {
    emails: emails.slice(0, 60),
    phone,
    whatsapp: wa ? wa[1] : '',
    socials,
    signals: {
      liveChat: LIVE_CHAT.test(text),
      booking: BOOKING.test(text),
      whatsappButton: WHATSAPP.test(text),
      contactForm: CONTACT_FORM.test(text),
      platform: (PLATFORMS.find(([, rx]) => rx.test(text)) || [''])[0],
    },
    name,
    morePages: findMorePages(text, pageUrl),
  };
}
