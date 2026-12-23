import test from 'node:test';
import assert from 'node:assert/strict';
import { pickEmail } from '../emailPicker';
import { robotsAllows } from '../robots';
import { isAllowedUrl, isPublicIp, Page } from '../safeFetch';
import { extractFacts } from '../siteExtract';
import { readSite } from '../siteReader';

// Invented company. ".example" never resolves, and every page here is a fake.
const SITE = 'https://www.brightsmile.example';

test('email picker: prefers the own-domain general inbox', () => {
  assert.equal(pickEmail(['dr.khan@brightsmile.example', 'info@brightsmile.example', 'brightsmile@gmail.com'], SITE), 'info@brightsmile.example');
});

test('email picker: own domain beats a free mail address', () => {
  assert.equal(pickEmail(['brightsmile@gmail.com', 'dr.khan@brightsmile.example'], SITE), 'dr.khan@brightsmile.example');
  // a font author's address from the font licence, and a made-up one, are never the company's
  assert.equal(pickEmail(['impallari@gmail.com', '1234@gmail.com'], SITE), '');
});

test('email picker: a free mail address is used when it is all there is', () => {
  assert.equal(pickEmail(['brightsmile.leeds@gmail.com'], SITE), 'brightsmile.leeds@gmail.com');
});

test('email picker: skips noreply addresses', () => {
  assert.equal(pickEmail(['noreply@brightsmile.example', 'no-reply@brightsmile.example', 'donotreply@brightsmile.example'], SITE), '');
});

test('email picker: skips image file names that look like emails', () => {
  assert.equal(pickEmail(['logo@2x.png', 'hero@3x.webp', 'icon@brightsmile.example.svg'], SITE), '');
});

test('email picker: skips website builder, tracker and agency addresses', () => {
  assert.equal(pickEmail(['support@wix.com', 'abc123@sentry.wixpress.com', 'hello@pixelforge-agency.example', 'you@example.com'], SITE), '');
});

test('email picker: skips placeholder addresses', () => {
  assert.equal(pickEmail(['name@brightsmile.example', 'email@domain.com'], SITE), '');
});

test('email picker: cleans mailto links and escaped leftovers', () => {
  assert.equal(pickEmail(['mailto:Hello@BrightSmile.example?subject=Hi'], SITE), 'hello@brightsmile.example');
  assert.equal(pickEmail(['u003einfo@brightsmile.example'], SITE), 'info@brightsmile.example');
});

test('extract: finds contact details, socials and pitch signals', () => {
  const html = `<html><head><title>Bright Smile Dental | Leeds</title><meta property="og:site_name" content="Bright Smile Dental"></head><body>
    <link rel="stylesheet" href="/wp-content/themes/x/style.css">
    <a href="mailto:info@brightsmile.example">Email us</a> <a href="tel:+44 113 496 0000">Call</a>
    <a href="https://wa.me/441134960000">WhatsApp</a>
    <a href="https://www.facebook.com/brightsmileleeds/">fb</a> <a href="https://www.facebook.com/sharer/sharer.php?u=x">share</a>
    <a href="https://instagram.com/brightsmile.leeds">ig</a> <a href="https://twitter.com/intent/tweet?x=1">tweet</a>
    <a href="/contact-us/">Contact</a> <a href="/about/">About</a> <a href="https://other.example/contact">Other</a>
    <form><input type="email"><textarea></textarea></form>
  </body></html>`;
  const f = extractFacts(html, `${SITE}/`);
  assert.deepEqual(f.emails, ['info@brightsmile.example']);
  assert.equal(f.phone, '+44 113 496 0000');
  assert.equal(f.whatsapp, '441134960000');
  assert.equal(f.socials.facebook, 'https://www.facebook.com/brightsmileleeds');
  assert.equal(f.socials.instagram, 'https://instagram.com/brightsmile.leeds');
  assert.equal(f.socials.x, '');
  assert.equal(f.name, 'Bright Smile Dental');
  assert.deepEqual(f.signals, { liveChat: false, booking: false, whatsappButton: true, contactForm: true, platform: 'WordPress' });
  assert.deepEqual(f.morePages, [`${SITE}/contact-us/`, `${SITE}/about/`]);
});

test('robots: longest rule wins and our own group is used when present', () => {
  const txt = 'User-agent: *\nDisallow: /private/\nAllow: /private/open\n\nUser-agent: GreatodealCompanyFinder\nDisallow: /';
  assert.equal(robotsAllows(txt, '/'), false);
  const general = 'User-agent: *\nDisallow: /private/\nAllow: /private/open';
  assert.equal(robotsAllows(general, '/'), true);
  assert.equal(robotsAllows(general, '/private/x'), false);
  assert.equal(robotsAllows(general, '/private/open'), true);
  assert.equal(robotsAllows('', '/anything'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow:', '/anything'), true);
});

test('SSRF: private, local and reserved addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.4.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  assert.equal(isPublicIp('93.184.216.34'), true);
  for (const url of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://192.168.0.10/admin', 'http://169.254.169.254/latest/meta-data', 'http://intranet/', 'http://db.internal/', 'ftp://brightsmile.example/', 'file:///etc/passwd', 'http://brightsmile.example:8080/', 'http://user:pw@brightsmile.example/']) {
    assert.equal(isAllowedUrl(url), false, url);
  }
  assert.equal(isAllowedUrl('https://www.brightsmile.example/contact'), true);
});

function fakeSite(pages: Record<string, string | null>) {
  const asked: string[] = [];
  const getPage = async (url: string): Promise<Page | null> => {
    asked.push(url);
    const body = pages[url];
    if (body === undefined) return { status: 404, url, contentType: 'text/html', body: '<html>Not found</html>' };
    if (body === null) return null;
    return { status: 200, url, contentType: 'text/html', body };
  };
  return { getPage, asked };
}

test('site reader: refuses a private address without fetching anything', async () => {
  const site = fakeSite({});
  const r = await readSite('http://192.168.1.20/', site);
  assert.equal(r.status, 'blocked');
  assert.deepEqual(site.asked, []);
});

test('site reader: respects robots.txt', async () => {
  const site = fakeSite({ [`${SITE}/robots.txt`]: 'User-agent: *\nDisallow: /', [SITE]: '<a href="mailto:info@brightsmile.example">x</a>' });
  const r = await readSite(SITE, site);
  assert.equal(r.status, 'blocked');
  assert.deepEqual(site.asked, [`${SITE}/robots.txt`]);
});

test('site reader: looks at the contact page when the home page has no email', async () => {
  const site = fakeSite({
    [SITE]: '<html><a href="/contact">Contact</a><a href="/about">About</a><a href="/blog/2024/contact-lenses-guide">Read our long blog post about contact lenses</a> hello@webagency.example</html>',
    [`${SITE}/contact`]: '<html>Write to reception@brightsmile.example</html>',
  });
  const r = await readSite(SITE, site);
  assert.equal(r.status, 'read');
  assert.equal(r.email, 'reception@brightsmile.example');
  assert.ok(!site.asked.includes(`${SITE}/about`), 'stops once an email is found');
  assert.ok(!site.asked.some((u) => u.includes('/blog/')), 'does not wander into blog posts');
});

test('site reader: reads at most two extra pages and reports no email', async () => {
  const site = fakeSite({
    [SITE]: '<html><a href="/contact">Contact</a><a href="/contact-form">Contact form</a><a href="/about">About</a></html>',
    [`${SITE}/contact`]: '<html>Call us</html>',
    [`${SITE}/contact-form`]: '<html>Form</html>',
    [`${SITE}/about`]: '<html>info@brightsmile.example</html>',
  });
  const r = await readSite(SITE, site);
  assert.equal(r.status, 'read');
  assert.equal(r.email, '');
  assert.equal(site.asked.filter((u) => !u.endsWith('robots.txt')).length, 3);
});

test('site reader: a site that does not answer is unreachable, not read', async () => {
  const r = await readSite(SITE, fakeSite({ [SITE]: null }));
  assert.equal(r.status, 'unreachable');
  assert.ok(r.error);
});
