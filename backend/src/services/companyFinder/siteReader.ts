import { pickEmail } from './emailPicker';
import { robotsAllows } from './robots';
import { GetPage, isAllowedUrl } from './safeFetch';
import { extractFacts, emptySignals, emptySocials, PageFacts, Signals, Socials } from './siteExtract';

export interface SiteResult {
  /** read: the site answered. unreachable: try again later. blocked: we may not read it. */
  status: 'read' | 'unreachable' | 'blocked';
  email: string;
  phone: string;
  whatsapp: string;
  socials: Socials;
  signals: Signals;
  name: string;
  error: string;
}

export interface SiteDeps {
  getPage: GetPage;
}

const SOCIAL_HOSTS = /(^|\.)(facebook\.com|instagram\.com|linkedin\.com|tiktok\.com|youtube\.com|twitter\.com|x\.com|linktr\.ee)$/i;
const ROBOTS_BLOCK = 'The site asks robots not to read it (robots.txt).';

const blank = (status: SiteResult['status'], error: string): SiteResult => ({
  status, email: '', phone: '', whatsapp: '', socials: emptySocials(), signals: emptySignals(), name: '', error,
});

/**
 * Reads one company website: the home page and, when it shows no usable email,
 * up to two more pages (Contact, About). Never throws.
 */
export async function readSite(website: string, deps: SiteDeps): Promise<SiteResult> {
  try {
    const typed = website.trim();
    const hasProtocol = /^https?:\/\//i.test(typed);
    const start = hasProtocol ? typed : `https://${typed}`;
    if (!isAllowedUrl(start)) return blank('blocked', 'Not a public web address.');

    // A social profile given as the "website" has nothing we may read for contact details.
    if (SOCIAL_HOSTS.test(new URL(start).hostname)) return blank('read', '');

    const robotsByOrigin = new Map<string, string>();
    const mayRead = async (url: string): Promise<boolean> => {
      const u = new URL(url);
      if (!robotsByOrigin.has(u.origin)) {
        const page = await deps.getPage(`${u.origin}/robots.txt`);
        // No robots.txt (or an HTML error page in its place) means no rules.
        const usable = !!page && page.status === 200 && !/<html|<!doctype/i.test(page.body.slice(0, 500));
        robotsByOrigin.set(u.origin, usable ? page!.body : '');
      }
      return robotsAllows(robotsByOrigin.get(u.origin)!, `${u.pathname}${u.search}`);
    };

    if (!(await mayRead(start))) return blank('blocked', ROBOTS_BLOCK);

    let home = await deps.getPage(start);
    if (!home && !hasProtocol) home = await deps.getPage(`http://${typed}`);
    if (!home) return blank('unreachable', 'The site did not answer.');
    if (home.status >= 400) return blank('unreachable', `The site answered with error ${home.status}.`);
    if (home.url !== start && !(await mayRead(home.url))) return blank('blocked', ROBOTS_BLOCK);

    const facts: PageFacts = extractFacts(home.body, home.url);
    let email = pickEmail(facts.emails, home.url);

    if (!email) {
      for (const link of facts.morePages) {
        if (!isAllowedUrl(link) || !(await mayRead(link))) continue;
        const page = await deps.getPage(link);
        if (!page || page.status >= 400) continue;
        const more = extractFacts(page.body, page.url);
        facts.phone = facts.phone || more.phone;
        facts.whatsapp = facts.whatsapp || more.whatsapp;
        for (const key of Object.keys(facts.socials) as Array<keyof Socials>) facts.socials[key] = facts.socials[key] || more.socials[key];
        facts.signals.liveChat = facts.signals.liveChat || more.signals.liveChat;
        facts.signals.booking = facts.signals.booking || more.signals.booking;
        facts.signals.whatsappButton = facts.signals.whatsappButton || more.signals.whatsappButton;
        facts.signals.contactForm = facts.signals.contactForm || more.signals.contactForm;
        email = pickEmail(more.emails, home.url);
        if (email) break;
      }
    }

    return { status: 'read', email, phone: facts.phone, whatsapp: facts.whatsapp, socials: facts.socials, signals: facts.signals, name: facts.name, error: '' };
  } catch {
    return blank('unreachable', 'The site could not be read.');
  }
}
