import test from 'node:test';
import assert from 'node:assert/strict';
import { inBestWindow, nextBestTime } from '../bestTime';
import { isNoColdEmailCountry, timeZoneFor } from '../country';
import { canDelete, MemoryOutreachStore, recordOpen, resolveClick, sendOne, SendDeps, unsubscribeByToken, whyNotEmail } from '../outreach';
import { buildEmail, BuiltEmail, missingText } from '../pitch';
import { MemoryCompanyStore, saveFound } from '../store';

// Nothing here sends real email: the mailer is a fake that only remembers what
// it was asked to send, and every company is invented on a ".example" domain.

const BASE = 'https://api.greatodeal.example/api/company-mail';
const SETTINGS = {
  subject: 'Quick idea for {company}',
  body: 'Hi,\n\nI saw {company} in {town} has no {missing}. We help {type}.\nSee https://greatodeal.example/work?a=1&b=2 for examples.\n\nZia',
  followUpBody: 'Just checking in about {company}.',
  postalAddress: '12 Sample Street\nLahore 54000, Pakistan',
  followUpDays: 4,
};

function setup(options: { failWith?: string } = {}) {
  const store = new MemoryOutreachStore();
  const sent: Array<BuiltEmail & { inReplyTo?: string }> = [];
  let n = 0;
  const deps: SendDeps = {
    mailer: {
      send: async (email) => {
        if (options.failWith) throw new Error(options.failWith);
        sent.push(email);
        return `msg-${sent.length}@greatodeal.example`;
      },
    },
    settings: SETTINGS,
    baseUrl: BASE,
    now: () => new Date('2026-03-03T10:00:00Z'),
    newId: () => `track-${String(++n).padStart(4, '0')}`,
  };
  return { store, sent, deps };
}

test('one email only: a company gets its first email once, however often it is tried', async () => {
  const { store, sent, deps } = setup();
  const c = store.add({ id: 'c1' });

  assert.equal(await sendOne(store, deps, 'c1', 'first'), 'sent');
  assert.equal(c.stage, 'emailed');

  // Tried again directly, and again after being queued by mistake.
  assert.equal(await sendOne(store, deps, 'c1', 'first'), 'skipped');
  c.queued.first = true;
  assert.equal(await sendOne(store, deps, 'c1', 'first'), 'skipped');
  assert.equal(sent.length, 1);
});

test('one email only: two sends at the same moment produce one email', async () => {
  const { store, sent, deps } = setup();
  store.add({ id: 'c1' });
  const outcomes = await Promise.all([sendOne(store, deps, 'c1', 'first'), sendOne(store, deps, 'c1', 'first')]);
  assert.deepEqual(outcomes.sort(), ['not_queued', 'sent']);
  assert.equal(sent.length, 1);
});

test('one email only: a new search never moves an emailed company back to "To send"', async () => {
  const found = { name: 'Bright Smile Dental', address: '1 High St', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb', phone: '', website: 'https://brightsmile.example', source: 'osm' as const, sourceId: 'node/1' };
  const companies = new MemoryCompanyStore();
  await saveFound(companies, [found], { businessType: 'dental', searchId: 's1' });
  // The row is emailed (outreach state lives on the same row, outside what a search may touch).
  const row = companies.rows[0] as any;
  row.stage = 'emailed';

  const again = await saveFound(companies, [{ ...found, source: 'tomtom', sourceId: 'tt-9', phone: '+44 113 496 0000' }], { businessType: 'dental', searchId: 's2' });
  assert.deepEqual(again, { added: 0, merged: 1 });
  assert.equal(companies.rows.length, 1);
  assert.equal((companies.rows[0] as any).stage, 'emailed');
});

test('follow-up: at most one, and only while there is no reply', async () => {
  const { store, sent, deps } = setup();
  const c = store.add({ id: 'c1', followUpWanted: true });
  await sendOne(store, deps, 'c1', 'first');
  assert.ok(c.followUpAt, 'a follow-up is planned');
  assert.equal(inBestWindow(c.followUpAt!, 'Europe/London'), true);
  assert.ok(c.followUpAt!.getTime() >= new Date('2026-03-07T10:00:00Z').getTime());

  assert.equal(await sendOne(store, deps, 'c1', 'followup'), 'sent');
  assert.equal(sent[1].subject, 'Re: Quick idea for Bright Smile Dental');
  assert.equal(sent[1].inReplyTo, 'msg-1@greatodeal.example');

  c.queued.followup = true;
  assert.equal(await sendOne(store, deps, 'c1', 'followup'), 'not_queued');
  assert.equal(sent.length, 2);
});

test('follow-up: not sent after a reply, and not before the first email', async () => {
  const { store, sent, deps } = setup();
  const c = store.add({ id: 'c1', followUpWanted: true });
  assert.equal(await sendOne(store, deps, 'c1', 'followup'), 'skipped');
  await sendOne(store, deps, 'c1', 'first');
  c.result = 'replied';
  assert.equal(await sendOne(store, deps, 'c1', 'followup'), 'skipped');
  assert.equal(sent.length, 1);
});

test('Germany and Austria are skipped', async () => {
  const { store, sent, deps } = setup();
  store.add({ id: 'de1', country: 'Germany', countryCode: 'de' });
  store.add({ id: 'at1', country: 'Österreich', countryCode: '' });
  store.add({ id: 'de2', country: '', countryCode: '', domainKey: 'zahnarzt-muster.de', email: 'info@zahnarzt-muster.de' });
  store.add({ id: 'at2', country: 'United Kingdom', countryCode: 'gb', domainKey: 'praxis.example', email: 'praxis@gmx.at' });
  for (const id of ['de1', 'at1', 'de2', 'at2']) {
    assert.equal(await sendOne(store, deps, id, 'first'), 'skipped', id);
    assert.match(store.companies.get(id)!.error, /Germany and Austria/);
    assert.equal(store.companies.get(id)!.stage, 'to_send');
  }
  assert.equal(sent.length, 0);
  assert.equal(isNoColdEmailCountry({ country: 'Switzerland', countryCode: 'ch', domainKey: 'praxis.ch', email: 'info@praxis.ch' }), false);
  assert.equal(isNoColdEmailCountry({ country: 'United Kingdom', countryCode: 'gb', domainKey: 'deli.example/at', email: 'hi@deli.example' }), false);
});

test('unsubscribe: one click, no login, and the company is never emailed again', async () => {
  const { store, sent, deps } = setup();
  const c = store.add({ id: 'c1', followUpWanted: true });
  await sendOne(store, deps, 'c1', 'first');

  const link = /https:\/\/\S+\/u\/([a-f0-9]+)/.exec(sent[0].text);
  assert.ok(link, 'the email carries an unsubscribe link');
  assert.equal(link![1], c.unsubToken);
  assert.match(sent[0].html, new RegExp(`${BASE}/u/${c.unsubToken}`));
  assert.equal(sent[0].headers['List-Unsubscribe'], `<${BASE}/u/${c.unsubToken}>`);

  assert.equal(await unsubscribeByToken(store, link![1], new Date()), true);
  assert.equal(c.unsubscribed, true);

  c.queued.followup = true;
  assert.equal(await sendOne(store, deps, 'c1', 'followup'), 'skipped');
  assert.equal(sent.length, 1);
  assert.equal(canDelete(c), false, 'an unsubscribed company cannot be deleted');
});

test('unsubscribe: also stops a company that was never emailed, and bad tokens do nothing', async () => {
  const { store, sent, deps } = setup();
  const c = store.add({ id: 'c2' });
  assert.equal(await unsubscribeByToken(store, 'not-a-token', new Date()), false);
  assert.equal(await unsubscribeByToken(store, 'ffffffffffffffff', new Date()), false);
  assert.equal(await unsubscribeByToken(store, c.unsubToken, new Date()), true);
  c.queued.first = true;
  assert.equal(await sendOne(store, deps, 'c2', 'first'), 'skipped');
  assert.equal(sent.length, 0);
  assert.equal(canDelete({ stage: 'to_send', unsubscribed: false }), true);
  assert.equal(canDelete({ stage: 'emailed', unsubscribed: false }), false);
});

test('every email has the postal address, and none is sent without one', async () => {
  const { store, sent, deps } = setup();
  store.add({ id: 'c1' });
  store.add({ id: 'c2' });
  await sendOne(store, deps, 'c1', 'first');
  assert.match(sent[0].text, /12 Sample Street, Lahore 54000, Pakistan/);
  assert.match(sent[0].html, /12 Sample Street, Lahore 54000, Pakistan/);

  const noAddress = { ...deps, settings: { ...SETTINGS, postalAddress: '  ' } };
  assert.equal(await sendOne(store, noAddress, 'c2', 'first'), 'skipped');
  assert.equal(sent.length, 1);
});

test('a failed send keeps its error, is not counted as emailed, and can be retried', async () => {
  const failing = setup({ failWith: 'Mailbox unavailable (550)' });
  const c = failing.store.add({ id: 'c1' });
  assert.equal(await sendOne(failing.store, failing.deps, 'c1', 'first'), 'failed');
  assert.equal(c.stage, 'to_send');
  assert.equal(c.error, 'Mailbox unavailable (550)');

  // Retry: queued again, this time the mail server accepts it.
  const working = setup();
  c.queued.first = true;
  assert.equal(await sendOne(failing.store, working.deps, 'c1', 'first'), 'sent');
  assert.equal(c.stage, 'emailed');
  assert.equal(working.sent.length, 1);
});

test('placeholders are filled from what the website read found', () => {
  const company = { name: 'Bright Smile Dental', nameProvisional: false, town: 'Leeds', businessType: 'dental', domainKey: 'brightsmile.example', email: 'info@brightsmile.example', unsubToken: 'abcdef0123456789', signals: { liveChat: false, booking: true, whatsappButton: false, contactForm: true, platform: 'WordPress' } };
  const email = buildEmail(company, SETTINGS, { kind: 'first', trackId: '', baseUrl: BASE });
  assert.equal(email.subject, 'Quick idea for Bright Smile Dental');
  assert.match(email.text, /I saw Bright Smile Dental in Leeds has no a live chat\. We help dental practices\./);
  assert.equal(email.links.length, 0, 'a preview tracks nothing');
  assert.doesNotMatch(email.html, /<img/);

  assert.equal(missingText({ liveChat: true, booking: false, whatsappButton: true, contactForm: true, platform: '' }, 'law'), 'online booking');
  assert.equal(missingText(null, 'law'), 'a quick way to answer new enquiries');
  // A Google row whose name is still a placeholder is addressed by its domain.
  assert.match(buildEmail({ ...company, nameProvisional: true }, SETTINGS, { kind: 'first', trackId: '', baseUrl: BASE }).subject, /brightsmile\.example/);
});

test('open tracking: counts opens and keeps the first time', async () => {
  const { store, sent, deps } = setup();
  const c = store.add({ id: 'c1' });
  await sendOne(store, deps, 'c1', 'first');
  const pixel = /<img src="([^"]+)"/.exec(sent[0].html);
  assert.ok(pixel);
  assert.equal(pixel![1], `${BASE}/o/track-0001.gif`);

  await recordOpen(store, 'track-0001', new Date('2026-03-03T11:00:00Z'));
  await recordOpen(store, 'track-0001', new Date('2026-03-04T09:00:00Z'));
  await recordOpen(store, 'unknown-track-id', new Date());
  assert.equal(c.opens, 2);
  assert.equal(c.firstOpenedAt!.toISOString(), '2026-03-03T11:00:00.000Z');
});

test('click tracking: records the click and forwards to the stored address', async () => {
  const { store, sent, deps } = setup();
  const c = store.add({ id: 'c1' });
  await sendOne(store, deps, 'c1', 'first');
  assert.match(sent[0].html, new RegExp(`href="${BASE}/c/track-0001/l1"`));
  assert.doesNotMatch(sent[0].html, /href="https:\/\/greatodeal\.example\/work/);

  assert.equal(await resolveClick(store, 'track-0001', 'l1', new Date()), 'https://greatodeal.example/work?a=1&b=2');
  assert.equal(c.clicks, 1);
});

test('no open redirect: only stored addresses are ever returned', async () => {
  const { store, deps } = setup();
  const c = store.add({ id: 'c1' });
  await sendOne(store, deps, 'c1', 'first');

  // Unknown link, unknown email, and attempts to smuggle an address in the ids.
  assert.equal(await resolveClick(store, 'track-0001', 'l2', new Date()), null);
  assert.equal(await resolveClick(store, 'track-9999', 'l1', new Date()), null);
  assert.equal(await resolveClick(store, 'track-0001', 'https://evil.example', new Date()), null);
  assert.equal(await resolveClick(store, 'track-0001', '//evil.example', new Date()), null);
  assert.equal(await resolveClick(store, 'https://evil.example', 'l1', new Date()), null);
  assert.equal(c.clicks, 0);

  // A stored link that is not a web address is not followed either.
  store.emails.get('track-0001')!.links = [{ id: 'l1', url: 'javascript:alert(1)' }];
  assert.equal(await resolveClick(store, 'track-0001', 'l1', new Date()), null);
});

test('best time: Tuesday to Thursday, 9 to noon, in the company\'s own time zone', () => {
  // Tuesday 3 March 2026, 10:00 in London: already inside the window.
  const tueLondon = new Date('2026-03-03T10:00:00Z');
  assert.equal(inBestWindow(tueLondon, 'Europe/London'), true);
  assert.equal(nextBestTime(tueLondon, 'Europe/London').getTime(), tueLondon.getTime());

  // The same moment is 05:00 in New York: wait for 09:00 there (14:00 UTC).
  assert.equal(inBestWindow(tueLondon, 'America/New_York'), false);
  assert.equal(nextBestTime(tueLondon, 'America/New_York').toISOString(), '2026-03-03T14:00:00.000Z');

  // Thursday 12:00 is too late: next is Tuesday 09:00.
  assert.equal(nextBestTime(new Date('2026-03-05T12:00:00Z'), 'Europe/London').toISOString(), '2026-03-10T09:00:00.000Z');
  // Friday, Saturday, Sunday and Monday all wait for Tuesday.
  for (const day of ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09']) {
    assert.equal(nextBestTime(new Date(`${day}T10:00:00Z`), 'Europe/London').toISOString(), '2026-03-10T09:00:00.000Z', day);
  }
  // Tuesday evening in Sydney is still Tuesday morning in UTC: go to Wednesday 09:00 Sydney (22:00 UTC Tuesday).
  assert.equal(nextBestTime(new Date('2026-03-03T08:00:00Z'), 'Australia/Sydney').toISOString(), '2026-03-03T22:00:00.000Z');
  // After the clocks change in London (BST), 09:00 local is 08:00 UTC.
  assert.equal(nextBestTime(new Date('2026-04-06T12:00:00Z'), 'Europe/London').toISOString(), '2026-04-07T08:00:00.000Z');
  // Half-hour zones land on their own 09:00 (India is UTC+5:30).
  assert.equal(nextBestTime(new Date('2026-03-02T12:00:00Z'), 'Asia/Kolkata').toISOString(), '2026-03-03T03:30:00.000Z');
  // An unknown zone does not break sending.
  assert.equal(nextBestTime(tueLondon, 'Not/AZone').getTime(), tueLondon.getTime());
});

test('time zone comes from the country, and from the longitude in wide countries', () => {
  assert.equal(timeZoneFor('gb'), 'Europe/London');
  assert.equal(timeZoneFor('US', -118.2), 'America/Los_Angeles');
  assert.equal(timeZoneFor('us', -87.6), 'America/Chicago');
  assert.equal(timeZoneFor('us', -74), 'America/New_York');
  assert.equal(timeZoneFor('au', 115.9), 'Australia/Perth');
  assert.equal(timeZoneFor('zz'), 'Etc/UTC');
});

test('rules are explained in plain words', () => {
  const { store } = setup();
  const c = store.add({ id: 'c1' });
  assert.equal(whyNotEmail(c, 'first'), '');
  assert.match(whyNotEmail({ ...c, email: '' }, 'first'), /No email/);
  assert.match(whyNotEmail({ ...c, putAside: true }, 'first'), /Put aside/);
  assert.match(whyNotEmail({ ...c, stage: 'emailed' }, 'first'), /one first email/);
});
