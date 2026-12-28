import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getBusinessType } from '../businessTypes';
import { buildOverpassQuery } from '../osm';
import { buildEmail, DEFAULT_BODY, DEFAULT_SUBJECT, pitchFor, typeWords } from '../pitch';
import { demoBrief, nicheFor, playbookFor, prompt, sampleVariables, websiteGaps } from '../callAgent';
import { dealPrompt, DealSettings } from '../dealDesk';

// Call centers: found, emailed, phoned and answered with their own talk, not the booking / website-chat talk.

const area = { lat: 55.86, lon: -4.25, radiusKm: 10, town: 'Glasgow', country: 'United Kingdom', countryCode: 'gb' };
const settings = { subject: DEFAULT_SUBJECT, body: DEFAULT_BODY, followUpBody: '', postalAddress: '1 High Street, Glasgow' };
const company = (businessType: string) => ({
  name: 'Clyde Contact', nameProvisional: false, town: 'Glasgow', businessType, domainKey: 'clydecontact.example', email: 'hello@clydecontact.example',
  unsubToken: 'tok', signals: { booking: false, liveChat: false, whatsappButton: false, contactForm: true } as any,
});

test('call centers can be searched: tagged offices and offices named like one, never by Geoapify category', () => {
  const type = getBusinessType('call_center');
  assert.ok(type);
  assert.equal(type!.label, 'Call centers');
  assert.equal(type!.query, 'call center');
  assert.deepEqual(type!.geoapify, []);
  const q = buildOverpassQuery(type!, area);
  assert.match(q, /nwr\["office"="call_centre"\]\["name"\]/);
  assert.match(q, /nwr\["office"\]\["name"~"call \?cent\(er\|re\)[^"]*",i\]/);
  assert.ok(!q.includes('\\'), 'no backslash inside the Overpass string');
  // the other kinds keep their exact old query
  assert.ok(!buildOverpassQuery(getBusinessType('dental')!, area).includes('name"~'));
});

test('a call center gets its own pitch email, everyone else keeps the one on the email settings', () => {
  const cc = buildEmail(company('call_center'), pitchFor('call_center', settings), { kind: 'first', trackId: '', baseUrl: 'https://x.example/api/company-mail' });
  assert.equal(cc.subject, 'Clyde Contact: who listens to your call recordings?');
  assert.match(cc.text, /hot, warm or cold/);
  assert.match(cc.text, /best time/);
  assert.ok(!cc.text.includes('online booking'));
  assert.match(cc.text, /1 High Street, Glasgow/); // footer and unsubscribe stay
  assert.match(cc.text, /Unsubscribe/);

  const follow = buildEmail(company('call_center'), pitchFor('call_center', settings), { kind: 'followup', trackId: '', baseUrl: 'https://x.example', firstSubject: cc.subject });
  assert.equal(follow.subject, `Re: ${cc.subject}`);
  assert.match(follow.text, /one and only follow-up/);

  const dental = buildEmail(company('dental'), pitchFor('dental', settings), { kind: 'first', trackId: '', baseUrl: 'https://x.example' });
  assert.equal(dental.subject, 'Clyde Contact: enquiries that arrive after closing time');
  assert.equal(typeWords('call_center'), 'call centers');
});

test('Sara follows the call-center playbook: their pain, our agents, the reveal at the end, honest if asked', () => {
  const book = playbookFor('call_center', 'Sara', 'Clyde Contact', 'hello@clydecontact.example');
  assert.ok(!book.includes('{{'), 'a dynamic value must not hold other variables');
  assert.match(book, /call recordings/);
  assert.match(book, /hot, warm or cold/);
  assert.match(book, /best time/);
  assert.match(book, /I'm Sara, and I'm actually one of those AI agents myself/);
  assert.match(book, /say yes at once, honestly/);
  assert.match(book, /Never say you are a human/);
  assert.match(book, /hello@clydecontact\.example/);
  assert.equal(playbookFor('dental', 'Sara', 'X', 'y'), 'none');

  const words = prompt();
  assert.match(words, /\{\{playbook\}\}/);
  assert.match(words, /never say you are a human/);
});

test('a call center is never told what its website lacks; the sample test call uses the playbook', () => {
  assert.deepEqual(websiteGaps({ booking: false, liveChat: false, whatsappButton: false, contactForm: false }, 'call_center'), []);
  assert.equal(websiteGaps({ booking: false }, 'dental').length, 1);
  assert.match(nicheFor('call_center').ask, /call recordings/);

  const s = { agentName: 'Sara' } as any;
  const cc = sampleVariables(s, 'call_center');
  assert.notEqual(cc.playbook, 'none');
  assert.equal(cc.business_kind, 'call centers');
  assert.equal(sampleVariables(s, 'dental').playbook, 'none');
});

test('the demo and the AI email answers speak about calling agents for a call center', () => {
  const brief = demoBrief({ name: 'Clyde Contact', business_type: 'call_center', town: 'Glasgow', country: 'United Kingdom', website: 'https://clydecontact.example', signals: null },
    { summary: 'They pay a QA lead to listen to recordings.' }, 'Sara');
  assert.match(brief, /AI calling agent working for Clyde Contact/);
  assert.match(brief, /QA lead/);

  const deal: DealSettings = { autoSend: true, delayMin: 5, bookingLink: '', whatsapp: '', offer: '', signer: 'Zia Shafique', nudges: 2, nudgeDays: 2 };
  const input = (businessType: string) => ({
    kind: 'answer' as const, nudgeNumber: 0, settings: deal, company: { name: 'Clyde Contact', businessType, town: 'Glasgow', country: 'UK', website: '' },
    demoUrl: '', callNotes: '', conversation: [], replySubject: 'Re: hi',
  });
  assert.match(dealPrompt(input('call_center')).system, /This business is a call center/);
  const other = dealPrompt(input('dental')).system;
  assert.ok(!other.includes('call center'));
  assert.ok(!/\n\n/.test(other.split('PLANS AND PRICES')[0].trimEnd()), 'no empty line left where the call-center note would be');
});
