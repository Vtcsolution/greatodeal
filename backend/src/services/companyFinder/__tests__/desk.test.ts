import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { inCallWindow, nextCallTime } from '../bestTime';
import { addByHand, clearNotEmailed, deskCounts, editCompanyRow, listDesk, nextReadyIds, readSiteAgainRow, setWhatsappSentRow } from '../desk';
import { listCities, listCountries, listStates } from '../geo';
import { pgCompanyStore } from '../pgStore';
import { saveFound } from '../store';
import { FoundCompany } from '../types';

// The working list of the Find companies page, on a real PostgreSQL engine
// that runs inside the test. All companies are invented, on ".example" domains.

const found = (over: Partial<FoundCompany> & { name: string; sourceId: string }): FoundCompany => ({
  address: '1 High St', town: 'Leeds', country: 'United Kingdom', countryCode: 'gb', phone: '', website: '', source: 'osm', ...over,
});

// Tuesday 10:30 in London: a good time to email and to phone there. In New York it is 05:30.
const TUESDAY = new Date('2026-03-03T10:30:00Z');

test('best time to phone: Tuesday to Thursday, 10 to 11:30 or 2 to 4 pm, their time', () => {
  assert.equal(inCallWindow(TUESDAY, 'Europe/London'), true);
  assert.equal(inCallWindow(new Date('2026-03-03T12:00:00Z'), 'Europe/London'), false);
  assert.equal(inCallWindow(new Date('2026-03-03T14:30:00Z'), 'Europe/London'), true);
  assert.equal(inCallWindow(new Date('2026-03-02T10:30:00Z'), 'Europe/London'), false); // a Monday
  assert.equal(nextCallTime(new Date('2026-03-06T09:00:00Z'), 'Europe/London').toISOString(), '2026-03-10T10:00:00.000Z'); // Friday -> next Tuesday
  assert.equal(nextCallTime(TUESDAY, 'America/New_York').toISOString(), '2026-03-03T15:00:00.000Z');
});

test('countries, states and towns for the pickers', () => {
  assert.ok(listCountries().some((c) => c.code === 'GB' && c.name === 'United Kingdom'));
  assert.ok(listStates('GB').some((s) => s.name === 'England'));
  const england = listStates('GB').find((s) => s.name === 'England')!;
  assert.ok(listCities('GB', england.code).includes('Leeds'));
  assert.deepEqual(listStates('../etc'), []);
  assert.deepEqual(listCities('GB', "x' OR 1=1"), []);
});

test('the working list', async () => {
  const lite = new PGlite();
  const db: Db = {
    query: async (text, params) => {
      const r = await lite.query(text, params as any[]);
      return { rows: r.rows as any[], rowCount: r.affectedRows ?? 0 };
    },
    exec: async (sql) => {
      await lite.exec(sql);
    },
  };
  useDbForTests(db);
  forgetSchemaForTests();
  try {
    await ensureFinderSchema(db);
    await saveFound(pgCompanyStore, [
      found({ name: 'Bright Smile Dental', website: 'https://brightsmile.example', phone: '+44 113 496 0001', sourceId: 'n/1' }),
      found({ name: 'Oak Lane Dental', website: 'https://oaklane.example', sourceId: 'n/2' }),
      found({ name: 'Hudson Dental', website: 'https://hudson.example', phone: '+1 212 555 0100', town: 'New York', country: 'United States', countryCode: 'us', sourceId: 'n/3' }),
      found({ name: 'Zahnarzt Muster', website: 'https://zahnarzt-muster.example', town: 'Berlin', country: 'Germany', countryCode: 'de', sourceId: 'n/4' }),
      found({ name: 'Phone Only Dental', phone: '+44 113 496 0009', sourceId: 'n/5' }),
    ], { businessType: 'dental', searchId: '' });
    const idOf = async (name: string) => String((await db.query('SELECT id FROM companies WHERE name = $1', [name])).rows[0].id);
    await db.query(`UPDATE companies SET site_status = 'read', email = 'info@' || domain_key WHERE website <> ''`);

    const all = await listDesk({ filter: 'to_send', country: '', q: '', page: 1, pageSize: 50 }, '', TUESDAY);
    assert.equal(all.total, 5);
    const bright = all.rows.find((r: any) => r.name === 'Bright Smile Dental')!;
    assert.equal(bright.timeZone, 'Europe/London');
    assert.equal(bright.emailNow, true);
    assert.equal(bright.callNow, true);
    assert.equal(bright.bestEmailAt, TUESDAY.toISOString());
    assert.match(bright.whatsappText, /^Hi Bright Smile Dental team/);
    assert.match(bright.whatsappText, /dental practices/);
    assert.equal('searchLon' in bright, false);
    const hudson = all.rows.find((r: any) => r.name === 'Hudson Dental')!;
    assert.equal(hudson.timeZone, 'America/New_York');
    assert.equal(hudson.emailNow, false);
    assert.equal(hudson.bestEmailAt, '2026-03-03T14:00:00.000Z'); // 9 am in New York

    // Ready: has an email, and never Germany.
    const ready = await listDesk({ filter: 'ready', country: '', q: '', page: 1, pageSize: 50 }, '', TUESDAY);
    assert.deepEqual(ready.rows.map((r: any) => r.name).sort(), ['Bright Smile Dental', 'Hudson Dental', 'Oak Lane Dental']);
    assert.deepEqual((await listDesk({ filter: 'email_now', country: '', q: '', page: 1, pageSize: 50 }, '', TUESDAY)).rows.map((r: any) => r.name).sort(), ['Bright Smile Dental', 'Oak Lane Dental']);
    assert.deepEqual((await listDesk({ filter: 'call_now', country: '', q: '', page: 1, pageSize: 50 }, '', TUESDAY)).rows.map((r: any) => r.name).sort(), ['Bright Smile Dental', 'Phone Only Dental']);
    assert.deepEqual((await listDesk({ filter: 'whatsapp_only', country: '', q: '', page: 1, pageSize: 50 }, '', TUESDAY)).rows.map((r: any) => r.name), ['Phone Only Dental']);
    assert.equal((await listDesk({ filter: 'to_send', country: 'United States', q: '', page: 1, pageSize: 50 }, '', TUESDAY)).total, 1);
    assert.equal((await listDesk({ filter: 'to_send', country: '', q: 'oak', page: 1, pageSize: 50 }, 'Hello {company} in {town}', TUESDAY)).rows[0].whatsappText, 'Hello Oak Lane Dental in Leeds');

    const counts = await deskCounts(TUESDAY);
    assert.equal(counts.toSend, 5);
    assert.equal(counts.ready, 3);
    assert.equal(counts.emailNow, 2);
    assert.equal(counts.callNow, 2);
    assert.equal(counts.whatsappOnly, 1);
    assert.equal(counts.noWebsite, 1);
    assert.equal(counts.emailed, 0);
    assert.deepEqual(counts.countries.map((c) => c.country), ['Germany', 'United Kingdom', 'United States']);

    // Marking a WhatsApp as sent moves it to its own list.
    assert.equal(await setWhatsappSentRow(await idOf('Phone Only Dental'), true), true);
    assert.equal((await listDesk({ filter: 'whatsapp_only', country: '', q: '', page: 1, pageSize: 50 }, '', TUESDAY)).total, 0);
    assert.equal((await listDesk({ filter: 'whatsapp_sent', country: '', q: '', page: 1, pageSize: 50 }, '', TUESDAY)).total, 1);

    // Editing, with a bad address refused.
    const oak = await idOf('Oak Lane Dental');
    assert.match(await editCompanyRow(oak, { name: 'Oak Lane Dental', email: 'not an email', phone: '', whatsapp: '' }), /does not look right/);
    assert.equal(await editCompanyRow(oak, { name: 'Oak Lane Dental Care', email: 'desk@oaklane.example', phone: '0113 496 0002', whatsapp: '+44 113 496-0002' }), '');
    const edited = (await db.query('SELECT name, email, whatsapp FROM companies WHERE id = $1', [Number(oak)])).rows[0];
    assert.deepEqual(edited, { name: 'Oak Lane Dental Care', email: 'desk@oaklane.example', whatsapp: '441134960002' });

    assert.equal(await readSiteAgainRow(oak), true);
    assert.equal((await db.query('SELECT site_status FROM companies WHERE id = $1', [Number(oak)])).rows[0].site_status, 'pending');
    assert.equal(await readSiteAgainRow(await idOf('Phone Only Dental')), false);

    // The next ready ones, oldest first, never Germany.
    assert.deepEqual(await nextReadyIds(2), [await idOf('Bright Smile Dental'), oak]);

    // Adding by hand: once only.
    assert.equal(await addByHand({ website: 'www.newplace.example', name: '', email: '', country: 'United Kingdom', countryCode: 'GB', phone: '' }), 'added');
    assert.equal(await addByHand({ website: 'https://newplace.example/about', name: 'New Place', email: '', country: '', countryCode: '', phone: '' }), 'duplicate');
    assert.match(await addByHand({ website: 'not a site', name: '', email: '', country: '', countryCode: '', phone: '' }), /website/);

    // Clearing keeps emailed and waiting companies.
    await db.query(`UPDATE companies SET stage = 'emailed', emailed_at = now() WHERE name = 'Hudson Dental'`);
    await db.query(`UPDATE companies SET send_state = 'queued', send_at = now() WHERE name = 'Bright Smile Dental'`);
    assert.equal(await clearNotEmailed(), 4);
    assert.deepEqual((await db.query('SELECT name FROM companies ORDER BY name')).rows.map((r) => r.name), ['Bright Smile Dental', 'Hudson Dental']);
  } finally {
    useDbForTests(null);
    forgetSchemaForTests();
    await lite.close();
  }
});
