import OpenAI from 'openai';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { db } from '../../config/pg';
import { notify } from '../../utils/notify';
import { decryptSecret, encryptSecret } from '../companyFinder/secrets';
import { isAutomaticMail, looksAutomatic } from '../companyFinder/dealDesk';
import { fileKind, fileText, keepFile } from './cvText';

/**
 * Hiring: people email their CV to career@ or hr@ (aliases that land in one mailbox). Every few minutes
 * that mailbox is read, each person becomes one applicant of the job they wrote about, their files are
 * kept and read (PDF, Word, text; pictures are looked at), and the AI ranks them against the job: a score
 * out of 100, what they bring, what is missing, and each must-have checked with the evidence. The best
 * ones ring the bell. The AI judges the work only, never age, gender, religion, marital status or a photo.
 */

export interface MailFile { name: string; mime: string; data: Buffer; inline: boolean }
export interface InMail { messageId: string; from: string; fromName: string; subject: string; text: string; date: Date; files: MailFile[]; automatic: boolean }
export interface Login { user: string; pass: string; host: string; port: number; source: 'page' | 'server' | 'none' }

const OUR_DOMAIN = /@greatodeal\.(com|tech)$/i;
const MAX_TRIES = 3;
const TOP = 80;

export const verdictFor = (score: number) => (score >= TOP ? 'top' : score >= 65 ? 'good' : score >= 45 ? 'maybe' : 'no');

/* ---------- settings and login ---------- */

export async function hiringSettings() {
  const r = (await db().query('SELECT * FROM hiring_settings WHERE id = 1')).rows[0] || {};
  return {
    addresses: String(r.addresses || '').split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter((a) => /^[^@\s]+@[^@\s]+$/.test(a)),
    mailboxUser: String(r.mailbox_user || ''),
    hasPass: !!r.mailbox_pass,
    lastCheckAt: r.last_check_at || null, lastOkAt: r.last_ok_at || null, lastError: String(r.last_error || ''),
    storedPass: String(r.mailbox_pass || ''),
  };
}

/** The mailbox to read: the one typed on the Hiring page, else the server's own mailbox. */
export async function loginFor(): Promise<Login> {
  const s = await hiringSettings();
  const host = process.env.HIRING_IMAP_HOST || process.env.IMAP_HOST || (process.env.EMAIL_HOST || '').replace(/^smtp\./, 'imap.') || 'imap.hostinger.com';
  const port = Number(process.env.IMAP_PORT) || 993;
  if (s.mailboxUser && s.storedPass) {
    try {
      return { user: s.mailboxUser, pass: decryptSecret(s.storedPass), host, port, source: 'page' };
    } catch {
      /* the server's secret changed: fall back */
    }
  }
  const user = process.env.HIRING_IMAP_USER || process.env.IMAP_USER || process.env.EMAIL_USER || '';
  const pass = process.env.HIRING_IMAP_PASS || process.env.IMAP_PASS || process.env.EMAIL_PASS || '';
  return user && pass ? { user, pass, host, port, source: 'server' } : { user: '', pass: '', host, port, source: 'none' };
}

export async function saveHiringSettings(p: { addresses?: string; mailboxUser?: string; mailboxPass?: string; forgetLogin?: boolean }): Promise<void> {
  if (p.addresses !== undefined) {
    const list = String(p.addresses).split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter((a) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(a));
    await db().query('UPDATE hiring_settings SET addresses = $1 WHERE id = 1', [list.join(', ')]);
  }
  if (p.forgetLogin) await db().query(`UPDATE hiring_settings SET mailbox_user = '', mailbox_pass = '' WHERE id = 1`);
  if (p.mailboxUser !== undefined && String(p.mailboxUser).trim()) {
    await db().query('UPDATE hiring_settings SET mailbox_user = $1 WHERE id = 1', [String(p.mailboxUser).trim().toLowerCase().slice(0, 200)]);
  }
  if (p.mailboxPass) await db().query('UPDATE hiring_settings SET mailbox_pass = $1 WHERE id = 1', [encryptSecret(String(p.mailboxPass))]);
}

/* ---------- reading the mailbox ---------- */

/** New mails sent to any of the addresses since the day given, read from the inbox (left unread). */
async function realInbox(login: Login, addresses: string[], since: Date, known: (id: string) => Promise<boolean>): Promise<InMail[]> {
  const client = new ImapFlow({ host: login.host, port: login.port, secure: login.port === 993, auth: { user: login.user, pass: login.pass }, logger: false });
  (client as any).on('error', () => { /* reported by the check */ });
  const out: InMail[] = [];
  const timer = setTimeout(() => { try { (client as any).close(); } catch { /* ignore */ } }, 120_000);
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = new Set<number>();
      for (const address of addresses) {
        for (const field of ['to', 'cc'] as const) {
          const found = await client.search({ since, [field]: address } as any, { uid: true });
          for (const uid of found || []) uids.add(uid);
        }
      }
      const list = [...uids].sort((a, b) => a - b);
      if (!list.length) return out;
      const fresh: number[] = [];
      for await (const msg of client.fetch(list.join(','), { envelope: true }, { uid: true })) {
        const id = msg.envelope?.messageId || `uid-${msg.uid}@${login.user}`;
        if (!(await known(id))) fresh.push(msg.uid);
        if (fresh.length >= 100) break; // the rest on the next check
      }
      for (const uid of fresh) {
        const msg: any = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
        if (!msg?.source) continue;
        const parsed: any = await simpleParser(msg.source);
        const from = parsed.from?.value?.[0] || {};
        const subject = String(parsed.subject || '');
        const text = String(parsed.text || '').trim() || String(parsed.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        out.push({
          messageId: msg.envelope?.messageId || parsed.messageId || `uid-${uid}@${login.user}`,
          from: String(from.address || '').toLowerCase(), fromName: String(from.name || ''), subject, text, date: parsed.date || new Date(),
          files: (parsed.attachments || []).map((a: any) => ({ name: a.filename || 'file', mime: a.contentType || '', data: a.content as Buffer, inline: a.contentDisposition === 'inline' && !!a.cid })),
          automatic: isAutomaticMail(subject, String(from.address || ''), parsed.headers) || looksAutomatic(subject, text),
        });
      }
    } finally {
      lock.release();
    }
  } finally {
    clearTimeout(timer);
    try { await client.logout(); } catch { /* ignore */ }
  }
  return out;
}

/* ---------- the AI ---------- */

let client: OpenAI | null = null;
async function realJudge(system: string, user: string, images: string[]): Promise<string> {
  if (!process.env.OPENAI_API_KEY) throw new Error('No AI key on the server (OPENAI_API_KEY).');
  client = client || new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const content: any[] = [{ type: 'text', text: user }, ...images.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } }))];
  const r = await client.chat.completions.create({
    model: process.env.HIRING_MODEL || 'gpt-4o-mini',
    temperature: 0.2,
    max_tokens: 1500,
    response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: system }, { role: 'user', content }],
  });
  return r.choices[0]?.message?.content || '';
}

/** Swapped for fakes in tests. */
export const hiringOutside = {
  inbox: realInbox,
  judge: realJudge,
  tell: (title: string, message: string, meta: Record<string, unknown>) => notify('new_lead', title, message, undefined, meta),
};

/* ---------- one email in ---------- */

const WORDS = (text: string) => new Set(text.toLowerCase().match(/[a-z]{3,}/g) || []);

/** The open job this email is about: the one whose title words it uses most; else the newest open one. */
async function jobFor(mail: InMail): Promise<any | null> {
  const jobs = (await db().query(`SELECT * FROM hiring_jobs WHERE open ORDER BY created_at DESC, id DESC`)).rows;
  if (!jobs.length) return null;
  const said = WORDS(`${mail.subject} ${mail.text.slice(0, 3000)}`);
  let best = jobs[0];
  let bestHits = 0;
  for (const job of jobs) {
    const hits = [...WORDS(job.title)].filter((w) => !['and', 'the', 'for', 'site', 'full', 'time'].includes(w) && said.has(w)).length;
    if (hits > bestHits) { best = job; bestHits = hits; }
  }
  return best;
}

/** Saves one email: a new applicant, or more for one who already wrote (their CV, then their portfolio). */
export async function takeMail(mail: InMail): Promise<'added' | 'updated' | 'skipped'> {
  const seen = await db().query('SELECT 1 FROM applicant_mails WHERE message_id = $1', [mail.messageId]);
  if (seen.rows.length) return 'skipped';
  const skip = async () => { await db().query('INSERT INTO applicant_mails (message_id) VALUES ($1) ON CONFLICT DO NOTHING', [mail.messageId]); return 'skipped' as const; };
  if (!mail.from || OUR_DOMAIN.test(mail.from) || mail.automatic) return skip();
  const job = await jobFor(mail);
  if (!job) return skip();

  const files = mail.files.filter((f) => keepFile(f.name, f.mime, f.data.length, f.inline)).slice(0, 8);
  let cvText = '';
  const unread: string[] = [];
  for (const f of files) {
    const kind = fileKind(f.name, f.mime);
    const text = kind === 'image' ? '' : await fileText(f.name, f.mime, f.data);
    if (text.length >= 80) cvText += `\n\n=== ${f.name} ===\n${text.slice(0, 12_000)}`; // each file has its share, so a long one never hides the next
    else if (kind !== 'image') unread.push(f.name);
  }
  const text = mail.text.slice(0, 8000);
  const existing = (await db().query('SELECT id FROM applicants WHERE job_id = $1 AND lower(email) = $2', [job.id, mail.from])).rows[0];
  let id: number;
  let result: 'added' | 'updated';
  if (existing) {
    id = existing.id;
    result = 'updated';
    await db().query(
      `UPDATE applicants SET body = left(body || $2, 20000), cv_text = left(cv_text || $3, 60000),
         unread_files = trim(both ', ' from unread_files || ', ' || $4), ai_state = 'waiting', ai_tries = 0, ai_error = '',
         from_name = CASE WHEN from_name = '' THEN $5 ELSE from_name END WHERE id = $1`,
      [id, `\n\n--- Their email of ${mail.date.toISOString().slice(0, 10)}: ${mail.subject} ---\n${text}`, cvText, unread.join(', '), mail.fromName.slice(0, 160)]
    );
  } else {
    result = 'added';
    id = (await db().query(
      `INSERT INTO applicants (job_id, email, from_name, subject, body, cv_text, unread_files, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [job.id, mail.from, mail.fromName.slice(0, 160), mail.subject.slice(0, 300), text, cvText.trim().slice(0, 60000), unread.join(', '), mail.date.toISOString()]
    )).rows[0].id;
  }
  for (const f of files) {
    await db().query('INSERT INTO applicant_files (applicant_id, name, mime, size, data) VALUES ($1, $2, $3, $4, $5)', [id, f.name.slice(0, 200), f.mime || 'application/octet-stream', f.data.length, f.data]);
  }
  await db().query('INSERT INTO applicant_mails (message_id, applicant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [mail.messageId, id]);
  return result;
}

let checking: Promise<{ found: number; error: string }> | null = null;

/** Reads the mailbox now. Gives back how many applicant emails came in, or why it could not read. */
export function checkMailbox(now: Date = new Date()): Promise<{ found: number; error: string }> {
  if (checking) return checking;
  checking = (async () => {
    await db().query('UPDATE hiring_settings SET last_check_at = $1 WHERE id = 1', [now.toISOString()]);
    const login = await loginFor();
    const s = await hiringSettings();
    if (login.source === 'none') {
      const error = 'No mailbox to read: type the login of the mailbox career@ goes to (on this page).';
      await db().query('UPDATE hiring_settings SET last_error = $1 WHERE id = 1', [error]);
      return { found: 0, error };
    }
    if (!s.addresses.length) return { found: 0, error: 'No address to look for: add career@greatodeal.com on this page.' };
    const since = (await db().query(`SELECT min(since) AS d FROM hiring_jobs WHERE open`)).rows[0]?.d;
    if (!since) return { found: 0, error: '' };
    try {
      const mails = await hiringOutside.inbox(login, s.addresses, new Date(since), async (id) => (await db().query('SELECT 1 FROM applicant_mails WHERE message_id = $1', [id])).rows.length > 0);
      let found = 0;
      for (const m of mails) if ((await takeMail(m)) !== 'skipped') found += 1;
      await db().query(`UPDATE hiring_settings SET last_ok_at = $1, last_error = '' WHERE id = 1`, [now.toISOString()]);
      return { found, error: '' };
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'unknown';
      const error = /auth|login|credential|invalid|password/i.test(raw)
        ? `The mailbox ${login.user} refused the login. Type the right password on this page.`
        : `The mailbox ${login.user} could not be read: ${raw.slice(0, 160)}`;
      await db().query('UPDATE hiring_settings SET last_error = $1 WHERE id = 1', [error]);
      return { found: 0, error };
    }
  })().finally(() => { checking = null; });
  return checking;
}

/* ---------- ranking ---------- */

export function judgePrompt(job: any): string {
  return [
    'You are a careful, fair recruiter for Greatodeal (a software company in Lahore, Pakistan).',
    'You read one applicant: their emails and the text of their CV and other files (pictures of files may be attached too).',
    'Rank them for the job below, out of 100, on evidence only: what they actually did, for how long, and the results they show.',
    'Check every must-have the job asks for, one by one, and say met "yes", "no" or "unclear", with the words from their CV or email that show it.',
    'Real results (rankings won, traffic grown, numbers, named websites, live links) count much more than a list of skills.',
    'Never use age, gender, religion, marital status, ethnicity, family, photo or anything that is not about the work. Never invent anything they did not write.',
    'If the CV could not be read and there is little to go on, say so in the summary and give a low-confidence score.',
    '',
    `THE JOB: ${job.title}`,
    String(job.description || '').slice(0, 6000),
    '',
    'Answer with ONE JSON object only:',
    '{"name": "", "email": "", "phone": "", "city": "", "years": 0, "job_now": "their current or last job title and company",',
    ' "score": 0, "summary": "two short sentences: who they are and why this score",',
    ' "strengths": ["up to 5, each with its evidence"], "gaps": ["up to 5"],',
    ' "must_haves": [{"need": "", "met": "yes|no|unclear", "evidence": ""}],',
    ' "links": ["portfolio, LinkedIn, websites they worked on"], "questions": ["up to 3 questions to ask them in the interview"],',
    ' "red_flags": ["only real ones, for example no experience at all or a CV for a different job"]}',
    'years is their years of experience in this kind of work (a number, null if not known).',
  ].join('\n');
}

function parseJudgement(raw: string): any | null {
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : raw);
    const score = Math.round(Number(j.score));
    if (!Number.isFinite(score)) return null;
    return { ...j, score: Math.max(0, Math.min(100, score)) };
  } catch {
    return null;
  }
}

const list = (v: unknown, n: number) => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x.trim() : x)).filter(Boolean).slice(0, n) : []);

/** The AI ranks one applicant. Gives back the score, or null when it did not work (tried again later). */
export async function rankApplicant(id: number): Promise<number | null> {
  const a = (await db().query('SELECT a.*, j.title, j.description FROM applicants a JOIN hiring_jobs j ON j.id = a.job_id WHERE a.id = $1', [id])).rows[0];
  if (!a) return null;
  const pictures = (await db().query(
    `SELECT mime, data FROM applicant_files WHERE applicant_id = $1 AND mime IN ('image/jpeg', 'image/jpg', 'image/png', 'image/webp') AND size <= 4194304 ORDER BY id LIMIT 3`, [id]
  )).rows.map((f) => `data:${f.mime};base64,${Buffer.from(f.data).toString('base64')}`);
  const user = [
    `FROM: ${a.from_name || ''} <${a.email}>`,
    `SUBJECT: ${a.subject}`,
    '',
    'THEIR EMAIL(S):',
    String(a.body || '(empty)').slice(0, 8000),
    '',
    'THEIR CV AND FILES:',
    String(a.cv_text || '').slice(0, 36000) || '(no file text could be read)',
    a.unread_files ? `\nFiles we could not read as text: ${a.unread_files}` : '',
    pictures.length ? `\n${pictures.length} picture(s) of their files are attached.` : '',
  ].join('\n');
  let j: any = null;
  let error = '';
  try {
    j = parseJudgement(await hiringOutside.judge(judgePrompt(a), user, pictures));
    if (!j) error = 'The AI answer could not be read.';
  } catch (err) {
    error = (err instanceof Error ? err.message : 'The AI did not answer.').slice(0, 200);
  }
  if (!j) {
    await db().query(
      `UPDATE applicants SET ai_tries = ai_tries + 1, ai_error = $2, ai_state = CASE WHEN ai_tries + 1 >= $3 THEN 'failed' ELSE 'waiting' END WHERE id = $1`,
      [id, error, MAX_TRIES]
    );
    return null;
  }
  const years = j.years === null || j.years === undefined || j.years === '' ? null : Number(j.years);
  const review = {
    strengths: list(j.strengths, 5), gaps: list(j.gaps, 5), links: list(j.links, 10), questions: list(j.questions, 3), redFlags: list(j.red_flags, 3),
    mustHaves: list(j.must_haves, 8).filter((m: any) => m && typeof m === 'object').map((m: any) => ({
      need: String(m.need || '').slice(0, 200), met: ['yes', 'no', 'unclear'].includes(m.met) ? m.met : 'unclear', evidence: String(m.evidence || '').slice(0, 300),
    })),
  };
  const phone = String(j.phone || '').replace(/[^\d+ ()-]/g, '').trim().slice(0, 40);
  await db().query(
    `UPDATE applicants SET ai_state = 'done', ai_error = '', score = $2, verdict = $3, name = $4, phone = $5, city = $6, years = $7, job_now = $8,
       summary = $9, review = $10 WHERE id = $1`,
    [id, j.score, verdictFor(j.score), String(j.name || a.from_name || '').slice(0, 160), phone, String(j.city || '').slice(0, 120),
      Number.isFinite(years) ? years : null, String(j.job_now || '').slice(0, 200), String(j.summary || '').slice(0, 600), JSON.stringify(review)]
  );
  if (j.score >= TOP && !a.told) {
    await db().query('UPDATE applicants SET told = true WHERE id = $1', [id]);
    await hiringOutside.tell(`Top applicant: ${j.name || a.from_name || a.email} (${j.score}/100)`,
      `For ${a.title}. ${String(j.summary || '').slice(0, 300)} Open Hiring to see the CV.`, { kind: 'hiring', applicantId: String(id), jobId: String(a.job_id) });
  }
  return j.score;
}

/** By itself, every few minutes: the mailbox is read, then waiting applicants are ranked. */
let ticking = false;
export async function hiringTick(now: Date = new Date()): Promise<void> {
  if (ticking) return; // the last round is still ranking
  ticking = true;
  try {
    await tickOnce(now);
  } finally {
    ticking = false;
  }
}

async function tickOnce(now: Date): Promise<void> {
  const s = (await db().query('SELECT last_check_at FROM hiring_settings WHERE id = 1')).rows[0];
  const open = (await db().query('SELECT 1 FROM hiring_jobs WHERE open LIMIT 1')).rows.length;
  if (open && (!s?.last_check_at || now.getTime() - new Date(s.last_check_at).getTime() >= 4.5 * 60_000)) await checkMailbox(now);
  const waiting = (await db().query(`SELECT id FROM applicants WHERE ai_state = 'waiting' ORDER BY received_at LIMIT 10`)).rows;
  for (const r of waiting) await rankApplicant(r.id);
}

/* ---------- for the admin ---------- */

export async function hiringOverview() {
  const s = await hiringSettings();
  const login = await loginFor();
  const jobs = (await db().query(
    `SELECT j.*, count(a.id)::int AS applicants,
            count(a.id) FILTER (WHERE a.verdict = 'top')::int AS top,
            count(a.id) FILTER (WHERE a.status IN ('shortlisted', 'interview'))::int AS shortlisted,
            count(a.id) FILTER (WHERE a.ai_state = 'waiting')::int AS waiting
       FROM hiring_jobs j LEFT JOIN applicants a ON a.job_id = j.id GROUP BY j.id ORDER BY j.open DESC, j.created_at DESC, j.id DESC`
  )).rows;
  return {
    settings: { addresses: s.addresses, mailbox: login.user, source: login.source, typedUser: s.mailboxUser, lastCheckAt: s.lastCheckAt, lastOkAt: s.lastOkAt, lastError: s.lastError },
    jobs,
  };
}

export async function applicantsOf(jobId: number) {
  const rows = (await db().query(
    `SELECT a.id, a.email, a.from_name, a.subject, left(a.body, 6000) AS body, length(a.cv_text)::int AS cv_chars, a.unread_files, a.received_at, a.ai_state, a.ai_error,
            a.score, a.verdict, a.name, a.phone, a.city, a.years, a.job_now, a.summary, a.review, a.status, a.notes
       FROM applicants a WHERE a.job_id = $1 ORDER BY a.score DESC NULLS LAST, a.received_at DESC`, [jobId]
  )).rows;
  const files = (await db().query(
    `SELECT f.id, f.applicant_id, f.name, f.mime, f.size FROM applicant_files f JOIN applicants a ON a.id = f.applicant_id WHERE a.job_id = $1 ORDER BY f.id`, [jobId]
  )).rows;
  return rows.map((r) => ({ ...r, years: r.years === null ? null : Number(r.years), files: files.filter((f) => f.applicant_id === r.id) }));
}

export async function saveJob(id: number | null, p: { title?: string; description?: string; open?: boolean; since?: string }): Promise<number> {
  const title = String(p.title ?? '').trim().slice(0, 200);
  const since = /^\d{4}-\d{2}-\d{2}$/.test(String(p.since || '')) ? String(p.since) : null;
  if (id === null) {
    if (!title) throw new Error('Give the job a title.');
    return (await db().query(`INSERT INTO hiring_jobs (title, description, since) VALUES ($1, $2, COALESCE($3::date, CURRENT_DATE)) RETURNING id`,
      [title, String(p.description || '').slice(0, 8000), since])).rows[0].id;
  }
  const before = (await db().query('SELECT title, description FROM hiring_jobs WHERE id = $1', [id])).rows[0];
  if (!before) throw new Error('That job is not there.');
  await db().query(
    `UPDATE hiring_jobs SET title = COALESCE(NULLIF($2, ''), title), description = COALESCE($3, description), open = COALESCE($4, open), since = COALESCE($5::date, since) WHERE id = $1`,
    [id, title, p.description === undefined ? null : String(p.description).slice(0, 8000), p.open === undefined ? null : !!p.open, since]
  );
  const after = (await db().query('SELECT title, description FROM hiring_jobs WHERE id = $1', [id])).rows[0];
  if (after.title !== before.title || after.description !== before.description) {
    // the job changed: everyone is ranked again against what it asks now
    await db().query(`UPDATE applicants SET ai_state = 'waiting', ai_tries = 0 WHERE job_id = $1`, [id]);
  }
  return id;
}

export async function updateApplicant(id: number, p: { status?: string; notes?: string }): Promise<boolean> {
  const status = ['new', 'shortlisted', 'interview', 'rejected', 'hired'].includes(String(p.status)) ? String(p.status) : null;
  const r = await db().query('UPDATE applicants SET status = COALESCE($2, status), notes = COALESCE($3, notes) WHERE id = $1',
    [id, status, p.notes === undefined ? null : String(p.notes).slice(0, 4000)]);
  return r.rowCount === 1;
}

export async function rankAgain(id: number): Promise<number | null> {
  await db().query(`UPDATE applicants SET ai_state = 'waiting', ai_tries = 0 WHERE id = $1`, [id]);
  return rankApplicant(id);
}

export async function fileOf(id: number): Promise<{ name: string; mime: string; data: Buffer } | null> {
  const f = (await db().query('SELECT name, mime, data FROM applicant_files WHERE id = $1', [id])).rows[0];
  return f ? { name: f.name, mime: f.mime, data: Buffer.from(f.data) } : null;
}
