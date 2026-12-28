import { test } from 'node:test';
import assert from 'node:assert/strict';
import { domainKey, phoneKey, nameTownKey } from '../dedupe';
import { dropChains } from '../chains';
import { MemoryCompanyStore, saveFound } from '../store';
import { FoundCompany } from '../types';

// Invented companies on ".example" domains only.
const company = (over: Partial<FoundCompany>): FoundCompany => ({
  name: 'Bright Smile Dental', address: '1 High Street', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb',
  phone: '', website: '', source: 'osm', sourceId: 'node/1', ...over,
});
const meta = { businessType: 'dental', searchId: 's1' };

test('domain key ignores www, scheme, path and case', () => {
  assert.equal(domainKey('https://www.BrightSmile.example/contact?x=1'), 'brightsmile.example');
  assert.equal(domainKey('brightsmile.example'), 'brightsmile.example');
  assert.equal(domainKey(''), '');
  assert.equal(domainKey('not a url'), '');
});

test('shared hosts are keyed by page, not by the host', () => {
  assert.equal(domainKey('https://www.facebook.com/JoesGarage/'), 'facebook.com/joesgarage');
  assert.notEqual(domainKey('https://facebook.com/joesgarage'), domainKey('https://facebook.com/annas-salon'));
  assert.equal(domainKey('https://facebook.com'), '');
});

test('phone key matches local and international forms', () => {
  assert.equal(phoneKey('+44 113 496 0000', 'gb'), phoneKey('0113 496 0000', 'gb'));
  assert.equal(phoneKey('12', 'gb'), '');
});

test('name key ignores case, accents, punctuation and legal words', () => {
  assert.equal(nameTownKey('Café Rosé Ltd.', 'Leeds'), nameTownKey('cafe rose', 'LEEDS'));
});

test('same website from two sources is one row', async () => {
  const store = new MemoryCompanyStore();
  const r = await saveFound(store, [
    company({ website: 'https://brightsmile.example', sourceId: 'node/1' }),
    company({ name: 'Bright Smile Dental Practice', website: 'http://www.brightsmile.example/home', source: 'tomtom', sourceId: 't9', phone: '0113 496 0000' }),
  ], meta);
  assert.deepEqual(r, { added: 1, merged: 1 });
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].phone, '0113 496 0000', 'empty fields are filled in from the second source');
  assert.equal(store.rows[0].sources.length, 2);
});

test('searching again never creates a second row', async () => {
  const store = new MemoryCompanyStore();
  const found = [
    company({ website: 'https://brightsmile.example' }),
    company({ name: 'Hill Garage', phone: '0113 496 0111', sourceId: 'node/2' }),
    company({ name: 'Quiet Spa', sourceId: 'node/3' }),
  ];
  await saveFound(store, found, meta);
  const again = await saveFound(store, found, { ...meta, searchId: 's2' });
  assert.deepEqual(again, { added: 0, merged: 3 });
  assert.equal(store.rows.length, 3);
});

test('no website: matched by phone, then by name plus town', async () => {
  const store = new MemoryCompanyStore();
  await saveFound(store, [company({ name: 'Hill Garage', phone: '+44 113 496 0111' })], meta);
  // same phone, different spelling of the name
  await saveFound(store, [company({ name: 'Hill Garage & MOT', phone: '0113 496 0111', source: 'geoapify', sourceId: 'g1' })], meta);
  assert.equal(store.rows.length, 1);

  await saveFound(store, [company({ name: 'Quiet Spa', sourceId: 'node/3' })], meta);
  await saveFound(store, [company({ name: 'quiet spa ltd', source: 'tomtom', sourceId: 't3' })], meta);
  assert.equal(store.rows.length, 2);
});

test('a row saved without a website is completed, not doubled, when the website shows up later', async () => {
  const store = new MemoryCompanyStore();
  await saveFound(store, [company({ name: 'Hill Garage', phone: '0113 496 0111' })], meta);
  await saveFound(store, [company({ name: 'Hill Garage', phone: '0113 496 0111', website: 'https://hillgarage.example', source: 'tomtom', sourceId: 't1' })], meta);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].domainKey, 'hillgarage.example');
});

test('two different websites are two companies even with the same name and town', async () => {
  const store = new MemoryCompanyStore();
  await saveFound(store, [
    company({ name: 'City Dental', website: 'https://citydental-north.example' }),
    company({ name: 'City Dental', website: 'https://citydental-south.example', sourceId: 'node/2' }),
  ], meta);
  assert.equal(store.rows.length, 2);
});

test('same name in a different town is a different company', async () => {
  const store = new MemoryCompanyStore();
  await saveFound(store, [company({ name: 'Quiet Spa' }), company({ name: 'Quiet Spa', town: 'York', sourceId: 'node/2' })], meta);
  assert.equal(store.rows.length, 2);
});

test('a provisional (Google) name is replaced by a real one, never the other way round', async () => {
  const store = new MemoryCompanyStore();
  await saveFound(store, [company({ name: 'brightsmile', website: 'https://brightsmile.example', source: 'google', sourceId: 'gp1', nameProvisional: true })], meta);
  await saveFound(store, [company({ website: 'https://brightsmile.example' })], meta);
  assert.equal(store.rows[0].name, 'Bright Smile Dental');
  assert.equal(store.rows[0].nameProvisional, false);
});

test('chains are dropped: brand tag, known name, or three addresses in one search', () => {
  const { kept, dropped } = dropChains([
    company({ name: 'Independent Dental' }),
    company({ name: 'Tagged Brand Dental', brand: true }),
    company({ name: "McDonald's Leeds Central" }),
    company({ name: 'Smile Group', address: '1 A Road' }),
    company({ name: 'Smile Group', address: '2 B Road' }),
    company({ name: 'Smile Group', address: '3 C Road' }),
    company({ name: 'Two Branch Dental', address: '4 D Road' }),
    company({ name: 'Two Branch Dental', address: '5 E Road' }),
  ]);
  assert.deepEqual(kept.map((c) => c.name), ['Independent Dental', 'Two Branch Dental', 'Two Branch Dental']);
  assert.equal(dropped, 5);
});
