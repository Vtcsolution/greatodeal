import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { Db, useDbForTests } from '../../../config/pg';
import { ensureFinderSchema, forgetSchemaForTests } from '../../../db/finderSchema';
import { fileKind, fileText, keepFile } from '../cvText';
import {
  InMail, applicantsOf, checkMailbox, fileOf, hiringOutside, hiringOverview, hiringTick, judgePrompt, loginFor, rankAgain, saveHiringSettings, saveJob, updateApplicant, verdictFor,
} from '../hiring';

// Hiring against a real PostgreSQL engine inside the test. The mailbox and the AI are fakes; every person is
// invented, on ".example" addresses.

mongoose.set('bufferCommands', false);

/** A real PDF (the one the PDF reader ships for its own tests) with words that are known. */
const REAL_PDF = fs.readFileSync(require.resolve('pdf-parse/test/data/01-valid.pdf'));
const PDF_WORDS = 'Trace-based Just-in-Time Type Specialization';

const CV = 'Ayesha Khan SEO Specialist Lahore 4 years SEO grew organic traffic 220 percent for shopify stores featured snippets won';

let lite: PGlite;
let db: Db;
let inbox: InMail[] = [];
let inboxCalls = 0;
let inboxError = '';
let judged: Array<{ system: string; user: string; images: number }> = [];
let answer: (user: string) => string = () => '{}';
const told: string[] = [];

const mail = (over: Partial<InMail>): InMail => ({
  messageId: `<${Math.random().toString(36).slice(2)}@mail.example>`, from: 'someone@mail.example', fromName: '', subject: 'Application', text: 'Hello',
  date: new Date('2026-12-20T09:00:00Z'), files: [], automatic: false, ...over,
});

test('hiring', async (t) => {
  lite = new PGlite();
  db = {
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
  await ensureFinderSchema(db);
  const real = { ...hiringOutside };
  hiringOutside.inbox = async (_login, _addresses, _since, known) => {
    inboxCalls += 1;
    if (inboxError) throw new Error(inboxError);
    const out: InMail[] = [];
    for (const m of inbox) if (!(await known(m.messageId))) out.push(m);
    return out;
  };
  hiringOutside.judge = async (system, user, images) => {
    judged.push({ system, user, images: images.length });
    return answer(user);
  };
  hiringOutside.tell = async (title) => { told.push(title); };
  const env = { ...process.env };
  process.env.JWT_SECRET = 'test-secret-for-hiring';
  delete process.env.IMAP_USER; delete process.env.IMAP_PASS; delete process.env.EMAIL_USER; delete process.env.EMAIL_PASS;
  delete process.env.HIRING_IMAP_USER; delete process.env.HIRING_IMAP_PASS;
  t.after(async () => {
    Object.assign(hiringOutside, real);
    process.env = env;
    useDbForTests(null);
    await lite.close();
  });

  await t.test('CV files: PDF and text are read; signature logos are left out', async () => {
    assert.equal(fileKind('My CV.PDF', ''), 'pdf');
    assert.equal(fileKind('cv.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), 'docx');
    assert.equal(fileKind('scan.jpg', 'image/jpeg'), 'image');
    assert.ok((await fileText('cv.pdf', 'application/pdf', REAL_PDF)).includes(PDF_WORDS));
    assert.equal(await fileText('cv.txt', 'text/plain', Buffer.from('  plain cv  ')), 'plain cv');
    assert.equal(await fileText('broken.pdf', 'application/pdf', Buffer.from('not a pdf')), '');
    assert.equal(keepFile('logo.png', 'image/png', 5000, true), false, 'a small logo in a signature');
    assert.equal(keepFile('cv-photo.jpg', 'image/jpeg', 400_000, false), true, 'a CV sent as a photo');
    assert.equal(keepFile('cv.doc', 'application/msword', 50_000, false), true);
    assert.equal(keepFile('song.mp3', 'audio/mpeg', 50_000, false), false);
  });

  await t.test('the first job is there, as it was posted', async () => {
    const o = await hiringOverview();
    assert.equal(o.jobs.length, 1);
    assert.equal(o.jobs[0].title, 'SEO, AEO and GEO Specialist (On-site, Lahore)');
    assert.ok(o.jobs[0].description.includes('At least 2 years of SEO experience'));
    assert.deepEqual(o.settings.addresses, ['career@greatodeal.com', 'hr@greatodeal.com']);
    assert.equal(o.settings.source, 'none');
  });

  await t.test('no mailbox login: it says what to do, and reads nothing', async () => {
    const r = await checkMailbox();
    assert.equal(r.found, 0);
    assert.ok(r.error.includes('No mailbox to read'));
    assert.equal(inboxCalls, 0);
  });

  await t.test('the login typed on the page is kept encrypted and used', async () => {
    await saveHiringSettings({ mailboxUser: 'Zia@Greatodeal.example', mailboxPass: 'pw-typed-on-the-page' });
    const stored = (await db.query('SELECT mailbox_user, mailbox_pass FROM hiring_settings')).rows[0];
    assert.equal(stored.mailbox_user, 'zia@greatodeal.example');
    assert.ok(!stored.mailbox_pass.includes('pw-typed'), 'never saved as plain text');
    const login = await loginFor();
    assert.deepEqual([login.user, login.pass, login.source], ['zia@greatodeal.example', 'pw-typed-on-the-page', 'page']);
    // a wrong password: the page shows why
    inboxError = 'Authentication failed. Invalid credentials';
    const r = await checkMailbox();
    assert.ok(r.error.includes('refused the login'));
    assert.ok((await hiringOverview()).settings.lastError.includes('refused the login'));
    inboxError = '';
  });

  await t.test('emails come in: one applicant per person, files kept and read, our own and automatic mails left out', async () => {
    inbox = [
      mail({ from: 'ayesha@mail.example', fromName: 'Ayesha Khan', subject: 'Application for SEO Specialist', text: 'Please find my CV attached.',
        files: [{ name: 'Ayesha CV.pdf', mime: 'application/pdf', data: REAL_PDF, inline: false }, { name: 'cover.txt', mime: 'text/plain', data: Buffer.from(CV), inline: false }, { name: 'logo.png', mime: 'image/png', data: Buffer.alloc(3000), inline: true }] }),
      mail({ from: 'bilal@mail.example', fromName: 'Bilal', subject: 'Interested', text: 'I am interested. I have done some WordPress work.' }),
      mail({ from: 'zia@greatodeal.com', subject: 'Re: Interested', text: 'Thanks, we will be in touch.' }),
      mail({ from: 'mailer-daemon@mail.example', subject: 'Out of office', text: 'I am away', automatic: true }),
    ];
    const r = await checkMailbox();
    assert.deepEqual(r, { found: 2, error: '' });
    const list = await applicantsOf(1);
    assert.equal(list.length, 2);
    const ayesha = list.find((a) => a.email === 'ayesha@mail.example')!;
    assert.equal(ayesha.files.length, 2, 'the logo is left out');
    assert.equal(ayesha.files[0].name, 'Ayesha CV.pdf');
    assert.ok(ayesha.cv_chars > 50);
    assert.equal((await fileOf(ayesha.files[0].id))!.data.subarray(0, 5).toString(), '%PDF-');
    // read again: nothing twice
    assert.deepEqual(await checkMailbox(), { found: 0, error: '' });
    // she sends her portfolio later: the same applicant, more to read, ranked again
    inbox.push(mail({ from: 'ayesha@mail.example', subject: 'Portfolio', text: 'My portfolio: https://ayesha-seo.example/case-studies' }));
    assert.deepEqual(await checkMailbox(), { found: 1, error: '' });
    const again = (await applicantsOf(1)).filter((a) => a.email === 'ayesha@mail.example');
    assert.equal(again.length, 1);
    assert.ok(again[0].body.includes('ayesha-seo.example'));
  });

  await t.test('the AI ranks each one against the job, on evidence, and the best rings the bell', async () => {
    answer = (user) => (user.includes('220 percent')
      ? JSON.stringify({ name: 'Ayesha Khan', phone: '+92 300 1234567', city: 'Lahore', years: 4, job_now: 'SEO Specialist at a Shopify agency', score: 88,
        summary: 'Four years of SEO with real traffic results.', strengths: ['Grew organic traffic 220 percent'], gaps: ['No app store work shown'],
        must_haves: [{ need: 'At least 2 years of SEO', met: 'yes', evidence: '4 years SEO' }, { need: 'Portfolio with results', met: 'yes', evidence: 'case studies link' }],
        links: ['https://ayesha-seo.example/case-studies'], questions: ['Which snippets did you win?'], red_flags: [] })
      : JSON.stringify({ name: 'Bilal', score: 30, years: null, summary: 'No SEO experience shown.', must_haves: [{ need: 'At least 2 years of SEO', met: 'no', evidence: '' }] }));
    await hiringTick(new Date());
    const list = await applicantsOf(1);
    assert.deepEqual(list.map((a) => [a.name, a.score, a.verdict]), [['Ayesha Khan', 88, 'top'], ['Bilal', 30, 'no']]);
    assert.equal(list[0].years, 4);
    assert.equal(list[0].review.mustHaves[0].met, 'yes');
    assert.equal(list[0].phone, '+92 300 1234567');
    assert.deepEqual(told, ['Top applicant: Ayesha Khan (88/100)']);
    // the job and the fairness rules go to the AI
    const p = judged[0].system;
    assert.ok(p.includes('At least 2 years of SEO experience') && p.includes('Never use age, gender, religion'));
    assert.equal(judgePrompt({ title: 'X', description: 'Y' }).includes('THE JOB: X'), true);
    // ranked again: the bell is not rung twice
    assert.equal(await rankAgain(list[0].id), 88);
    assert.equal(told.length, 1);
  });

  await t.test('the AI fails: tried three times, then shown as failed', async () => {
    inbox.push(mail({ from: 'chen@mail.example', subject: 'SEO job', text: 'CV attached', files: [{ name: 'cv.txt', mime: 'text/plain', data: Buffer.from('SEO '.repeat(40)), inline: false }] }));
    answer = () => 'not json';
    for (let i = 0; i < 4; i++) await hiringTick(new Date(Date.now() + i * 10 * 60_000));
    const chen = (await applicantsOf(1)).find((a) => a.email === 'chen@mail.example')!;
    assert.equal(chen.ai_state, 'failed');
    assert.equal(chen.ai_error, 'The AI answer could not be read.');
  });

  await t.test('the admin shortlists, notes, and a changed job ranks everyone again', async () => {
    const [top] = await applicantsOf(1);
    assert.equal(await updateApplicant(top.id, { status: 'shortlisted', notes: 'Call on Monday' }), true);
    assert.equal(await updateApplicant(top.id, { status: 'boss' }), true, 'an unknown status is ignored');
    const after = (await applicantsOf(1))[0];
    assert.deepEqual([after.status, after.notes], ['shortlisted', 'Call on Monday']);
    await saveJob(1, { description: 'Now we need 5 years.' });
    assert.ok((await applicantsOf(1)).every((a) => a.ai_state === 'waiting'));
    // a second job: emails about it go to it
    const id = await saveJob(null, { title: 'Flutter Developer', description: 'Build our phone apps.', since: '2026-12-01' });
    inbox.push(mail({ from: 'sara.dev@mail.example', subject: 'Flutter Developer role', text: 'I build Flutter apps.' }));
    await checkMailbox();
    assert.equal((await applicantsOf(id)).length, 1);
    assert.equal(verdictFor(80), 'top');
    assert.equal(verdictFor(64), 'maybe');
  });
});
