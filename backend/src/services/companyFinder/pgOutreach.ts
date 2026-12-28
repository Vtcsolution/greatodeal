import crypto from 'crypto';
import { db, iso } from '../../config/pg';
import { sendPlainEmail } from '../../utils/emailService';
import { inBestWindow, nextBestTime } from './bestTime';
import { timeZoneFor } from './country';
import { isFreeMailDomain } from './emailPicker';
import { EmailKind, Mailer, OutCompany, OutreachStore, SendDeps, sendOne, whyNotEmail } from './outreach';
import { getSettingsRow } from './pgStore';
import { getDailyEmails, sentLastDay } from './desk';
import { PitchSettings } from './pitch';

/** The sending rules of outreach.ts, backed by PostgreSQL and the site's existing mail setup. */

const API_PUBLIC_URL = process.env.API_PUBLIC_URL || `http://localhost:${process.env.PORT || 5001}`;
export const MAIL_BASE_URL = `${API_PUBLIC_URL.replace(/\/+$/, '')}/api/company-mail`;

const INTERRUPTED = 'The send was interrupted. Look in your Sent folder before you try again.';
const ON_RECORD = 'An earlier send to this company is on record. Look in your Sent folder before you try again.';
const INTERRUPTED_AFTER_MINUTES = 15;

export function toOutCompany(row: any): OutCompany {
  return {
    id: String(row.id),
    name: row.name || '',
    nameProvisional: !!row.name_provisional,
    town: row.town || '',
    country: row.country || '',
    countryCode: row.country_code || '',
    businessType: row.business_type || '',
    domainKey: row.domain_key || '',
    email: row.email || '',
    stage: row.stage === 'emailed' ? 'emailed' : 'to_send',
    putAside: !!row.put_aside,
    unsubscribed: !!row.unsubscribed,
    bounced: !!row.bounced_at,
    unsubToken: row.unsub_token || '',
    signals: row.signals || null,
    result: row.result || 'waiting',
    followUpWanted: !!row.follow_up_wanted,
    timeZone: row.time_zone || 'Etc/UTC',
    firstSubject: row.first_subject || '',
    firstMessageId: row.first_message_id || '',
  };
}

export async function loadOutCompany(id: string): Promise<OutCompany | null> {
  const { rows } = await db().query('SELECT * FROM companies WHERE id = $1', [Number(id)]);
  return rows[0] ? toOutCompany(rows[0]) : null;
}

export const pgOutreachStore: OutreachStore = {
  getCompany: loadOutCompany,

  async claim(id: string, kind: EmailKind, trackId: string): Promise<boolean> {
    // One UPDATE that only succeeds while the row is still queued: two
    // senders at the same moment cannot both get through.
    const taken = kind === 'first'
      ? await db().query(
          `UPDATE companies SET send_state = 'sending', send_started_at = now(), updated_at = now()
           WHERE id = $1 AND stage = 'to_send' AND send_state = 'queued' AND NOT unsubscribed AND NOT put_aside AND bounced_at IS NULL`,
          [Number(id)]
        )
      : await db().query(
          `UPDATE companies SET follow_up_state = 'sending', send_started_at = now(), updated_at = now()
           WHERE id = $1 AND stage = 'emailed' AND follow_up_state = 'queued' AND NOT unsubscribed AND result = 'waiting' AND bounced_at IS NULL`,
          [Number(id)]
        );
    if (taken.rowCount !== 1) return false;

    try {
      // UNIQUE (company_id, kind) refuses a second email of the same kind.
      await db().query(`INSERT INTO company_emails (company_id, kind, track_id, status) VALUES ($1, $2, $3, 'sending')`, [Number(id), kind, trackId]);
      return true;
    } catch {
      if (kind === 'first') await db().query(`UPDATE companies SET send_state = 'failed', send_error = $2 WHERE id = $1 AND send_state = 'sending'`, [Number(id), ON_RECORD]);
      else await db().query(`UPDATE companies SET follow_up_state = 'failed', follow_up_error = $2 WHERE id = $1 AND follow_up_state = 'sending'`, [Number(id), ON_RECORD]);
      return false;
    }
  },

  async saveSent(id, kind, email, now, followUpAt): Promise<void> {
    // The company row first: it is what keeps a second email from going out.
    if (kind === 'first') {
      await db().query(
        `UPDATE companies SET stage = 'emailed', emailed_at = $2::timestamptz, send_state = 'none', send_error = '', send_at = NULL, result = 'waiting',
           first_subject = $3, first_message_id = $4,
           follow_up_state = CASE WHEN $5::timestamptz IS NULL THEN 'none' ELSE 'queued' END, follow_up_at = $5::timestamptz, updated_at = now()
         WHERE id = $1`,
        [Number(id), iso(now), email.subject, email.messageId, iso(followUpAt)]
      );
    } else {
      await db().query(
        `UPDATE companies SET follow_up_state = 'sent', follow_up_sent_at = $2::timestamptz, follow_up_error = '', updated_at = now() WHERE id = $1`,
        [Number(id), iso(now)]
      );
    }
    await db().query(
      `UPDATE company_emails SET status = 'sent', to_address = $2, subject = $3, body = $4, links = $5::jsonb, message_id = $6, sent_at = $7::timestamptz
       WHERE track_id = $1`,
      [email.trackId, email.to, email.subject, email.text, JSON.stringify(email.links), email.messageId, iso(now)]
    );
  },

  async saveFailed(id, kind, error): Promise<void> {
    await db().query(`DELETE FROM company_emails WHERE company_id = $1 AND kind = $2 AND status = 'sending'`, [Number(id), kind]);
    if (kind === 'first') await db().query(`UPDATE companies SET send_state = 'failed', send_error = $2, updated_at = now() WHERE id = $1 AND stage = 'to_send'`, [Number(id), error]);
    else await db().query(`UPDATE companies SET follow_up_state = 'failed', follow_up_error = $2, updated_at = now() WHERE id = $1`, [Number(id), error]);
  },

  async skip(id, kind, reason): Promise<void> {
    if (kind === 'first') {
      await db().query(
        `UPDATE companies SET send_state = 'none', send_error = $2, send_at = NULL, updated_at = now()
         WHERE id = $1 AND stage = 'to_send' AND send_state IN ('queued', 'failed')`,
        [Number(id), reason]
      );
    } else {
      await db().query(
        `UPDATE companies SET follow_up_state = 'none', follow_up_error = $2, follow_up_at = NULL, updated_at = now()
         WHERE id = $1 AND follow_up_state IN ('queued', 'failed')`,
        [Number(id), reason]
      );
    }
  },

  async findEmail(trackId) {
    const { rows } = await db().query(`SELECT company_id, links FROM company_emails WHERE track_id = $1 AND status = 'sent'`, [trackId]);
    return rows[0] ? { companyId: String(rows[0].company_id), links: rows[0].links || [] } : null;
  },

  async addOpen(trackId, now): Promise<void> {
    const { rows } = await db().query(
      `UPDATE company_emails SET open_count = open_count + 1, last_opened_at = $2::timestamptz, first_opened_at = COALESCE(first_opened_at, $2::timestamptz)
       WHERE track_id = $1 AND status = 'sent' RETURNING company_id`,
      [trackId, iso(now)]
    );
    if (!rows[0]) return;
    await db().query('UPDATE companies SET opens = opens + 1, first_opened_at = COALESCE(first_opened_at, $2::timestamptz) WHERE id = $1', [rows[0].company_id, iso(now)]);
  },

  async addClick(trackId, now): Promise<void> {
    const { rows } = await db().query(
      `UPDATE company_emails SET click_count = click_count + 1, first_clicked_at = COALESCE(first_clicked_at, $2::timestamptz)
       WHERE track_id = $1 AND status = 'sent' RETURNING company_id`,
      [trackId, iso(now)]
    );
    if (!rows[0]) return;
    await db().query('UPDATE companies SET clicks = clicks + 1, first_clicked_at = COALESCE(first_clicked_at, $2::timestamptz) WHERE id = $1', [rows[0].company_id, iso(now)]);
  },

  async unsubscribe(token, now): Promise<boolean> {
    // Marks the company and cancels anything still waiting to go out, in one statement.
    const { rowCount } = await db().query(
      `UPDATE companies SET unsubscribed = true, unsubscribed_at = COALESCE(unsubscribed_at, $2::timestamptz),
         send_state = CASE WHEN send_state IN ('queued', 'failed') THEN 'none' ELSE send_state END,
         send_at = CASE WHEN send_state IN ('queued', 'failed') THEN NULL ELSE send_at END,
         follow_up_state = CASE WHEN follow_up_state IN ('queued', 'failed') THEN 'none' ELSE follow_up_state END,
         follow_up_at = CASE WHEN follow_up_state IN ('queued', 'failed') THEN NULL ELSE follow_up_at END,
         updated_at = now()
       WHERE unsub_token = $1`,
      [token, iso(now)]
    );
    return rowCount === 1;
  },
};

// The one way out: the site's existing mail sender (utils/emailService.ts).
export const realMailer: Mailer = {
  send: async (email) =>
    (await sendPlainEmail({ to: email.to, subject: email.subject, html: email.html, text: email.text, headers: email.headers, inReplyTo: email.inReplyTo })) || '',
};

export async function loadPitchSettings(): Promise<PitchSettings & { followUpDays: number }> {
  const s = await getSettingsRow();
  return {
    subject: s.subject, body: s.body, followUpBody: s.followUpBody, postalAddress: s.postalAddress,
    followUpDays: s.followUpDays >= 2 && s.followUpDays <= 30 ? s.followUpDays : 4,
  };
}

export async function sendDeps(mailer: Mailer = realMailer, now?: Date): Promise<SendDeps> {
  return { mailer, settings: await loadPitchSettings(), baseUrl: MAIL_BASE_URL, now: () => now || new Date(), newId: () => crypto.randomBytes(12).toString('hex') };
}

export interface QueueOptions {
  mode: 'now' | 'at' | 'best';
  at?: Date;
  followUp: boolean;
  by: 'admin' | 'autopilot';
}

/**
 * Puts companies in the send queue. Companies that may not be emailed are left
 * where they are and counted by reason.
 */
export async function queueCompanies(ids: string[], options: QueueOptions, now: Date = new Date()): Promise<{ queued: number; skipped: Record<string, number> }> {
  const out = { queued: 0, skipped: {} as Record<string, number> };
  const skip = (reason: string) => {
    out.skipped[reason] = (out.skipped[reason] || 0) + 1;
  };
  if (ids.length === 0) return out;
  const { rows } = await db().query(
    `SELECT c.*, s.lon AS search_lon FROM companies c LEFT JOIN company_searches s ON s.id = c.search_id WHERE c.id = ANY($1::int[])`,
    [ids.map(Number)]
  );

  for (const row of rows) {
    const reason = whyNotEmail(toOutCompany(row), 'first');
    if (reason) {
      skip(reason);
      continue;
    }
    if (row.send_state === 'queued' || row.send_state === 'sending') {
      skip('Already waiting to be sent.');
      continue;
    }
    const timeZone = timeZoneFor(row.country_code, row.search_lon);
    const sendAt = options.mode === 'best' ? nextBestTime(now, timeZone) : options.mode === 'at' && options.at ? options.at : now;

    // A retry after an interrupted send: clear the unfinished claim so it can be taken again.
    if (row.send_state === 'failed') await db().query(`DELETE FROM company_emails WHERE company_id = $1 AND kind = 'first' AND status = 'sending'`, [row.id]);

    const done = await db().query(
      `UPDATE companies SET send_state = 'queued', send_at = $2::timestamptz, send_mode = $3, send_error = '', follow_up_wanted = $4, time_zone = $5, queued_by = $6, updated_at = now()
       WHERE id = $1 AND stage = 'to_send' AND NOT unsubscribed AND send_state IN ('none', 'failed')`,
      [row.id, iso(sendAt), options.mode, options.followUp, timeZone, options.by]
    );
    if (done.rowCount === 1) out.queued += 1;
    else skip('Already waiting to be sent.');
  }
  return out;
}

/** Takes companies out of the send queue again. Emailed companies are not touched. */
export async function unqueueByIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  // auto_queued_at is kept: after the admin cancels a send by hand, autopilot must not quietly queue it again.
  const { rowCount } = await db().query(
    `UPDATE companies SET send_state = 'none', send_at = NULL, queued_by = '', updated_at = now()
     WHERE id = ANY($1::int[]) AND stage = 'to_send' AND send_state = 'queued'`,
    [ids.map(Number)]
  );
  return rowCount;
}

/** Autopilot was switched off: everything it queued goes back to "To send". */
export async function unqueueAutopilot(): Promise<number> {
  const { rowCount } = await db().query(
    `UPDATE companies SET send_state = 'none', send_at = NULL, queued_by = '', auto_queued_at = NULL, updated_at = now()
     WHERE queued_by = 'autopilot' AND stage = 'to_send' AND send_state = 'queued'`
  );
  return rowCount;
}

export async function retryFollowUpRow(id: string): Promise<boolean> {
  await db().query(`DELETE FROM company_emails WHERE company_id = $1 AND kind = 'followup' AND status = 'sending'`, [Number(id)]);
  const { rowCount } = await db().query(
    `UPDATE companies SET follow_up_state = 'queued', follow_up_at = now(), follow_up_error = '', updated_at = now()
     WHERE id = $1 AND stage = 'emailed' AND follow_up_state = 'failed' AND NOT unsubscribed AND result = 'waiting'`,
    [Number(id)]
  );
  return rowCount === 1;
}

async function flagInterrupted(): Promise<void> {
  await db().query(
    `UPDATE companies SET send_state = 'failed', send_error = $1 WHERE send_state = 'sending' AND send_started_at < now() - make_interval(mins => $2)`,
    [INTERRUPTED, INTERRUPTED_AFTER_MINUTES]
  );
  await db().query(
    `UPDATE companies SET follow_up_state = 'failed', follow_up_error = $1 WHERE follow_up_state = 'sending' AND send_started_at < now() - make_interval(mins => $2)`,
    [INTERRUPTED, INTERRUPTED_AFTER_MINUTES]
  );
}

let sending = false;

/**
 * One turn of the send queue: sends at most ONE email, then returns. The
 * worker calls this on a timer, and that gap is the pause between emails.
 */
export async function sendQueueTick(mailer: Mailer = realMailer, at?: Date): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    const now = at || new Date(); // tests pass a fixed moment
    await flagInterrupted();
    let deps: SendDeps | null = null;
    const most = await getDailyEmails();
    if (most > 0 && (await sentLastDay(now)) >= most) return; // the day's emails are used up: the rest wait

    for (let i = 0; i < 25; i++) {
      const { rows } = await db().query(
        `SELECT id, send_mode, time_zone FROM companies WHERE stage = 'to_send' AND send_state = 'queued' AND send_at <= $1::timestamptz ORDER BY send_at, id LIMIT 1`,
        [iso(now)]
      );
      const next = rows[0];
      if (!next) break;
      const zone = next.time_zone || 'Etc/UTC';
      if (next.send_mode === 'best' && !inBestWindow(now, zone)) {
        // The morning window closed before its turn came: wait for the next one.
        await db().query(`UPDATE companies SET send_at = $2::timestamptz WHERE id = $1 AND send_state = 'queued'`, [next.id, iso(nextBestTime(now, zone))]);
        continue;
      }
      deps = deps || (await sendDeps(mailer, at));
      const outcome = await sendOne(pgOutreachStore, deps, String(next.id), 'first');
      if (outcome === 'sent' || outcome === 'failed') return;
    }

    for (let i = 0; i < 25; i++) {
      const { rows } = await db().query(
        `SELECT id, time_zone FROM companies WHERE stage = 'emailed' AND follow_up_state = 'queued' AND follow_up_at <= $1::timestamptz ORDER BY follow_up_at, id LIMIT 1`,
        [iso(now)]
      );
      const next = rows[0];
      if (!next) break;
      const zone = next.time_zone || 'Etc/UTC';
      if (!inBestWindow(now, zone)) {
        await db().query(`UPDATE companies SET follow_up_at = $2::timestamptz WHERE id = $1 AND follow_up_state = 'queued'`, [next.id, iso(nextBestTime(now, zone))]);
        continue;
      }
      deps = deps || (await sendDeps(mailer, at));
      const outcome = await sendOne(pgOutreachStore, deps, String(next.id), 'followup');
      if (outcome === 'sent' || outcome === 'failed') return;
    }
  } catch (err) {
    console.error('companyFinder send queue error:', err instanceof Error ? err.message : 'unknown');
  } finally {
    sending = false;
  }
}

/**
 * Called by the inbox reader for every new inbox message: a reply from a
 * company we emailed marks it "replied" and cancels its follow-up.
 */
export async function markCompanyReplied(fromAddress: string, when: Date): Promise<Array<{ id: number; name: string }>> {
  const email = fromAddress.trim().toLowerCase();
  const domain = (email.split('@')[1] || '').replace(/^www\./, '');
  if (!domain) return [];
  // A colleague answering from the company's own domain counts too (not for gmail and the like).
  const ownDomain = isFreeMailDomain(domain) ? '' : domain;
  const { rows } = await db().query(
    `UPDATE companies SET result = 'replied', replied_at = $3::timestamptz,
       follow_up_state = CASE WHEN follow_up_state IN ('queued', 'failed') THEN 'none' ELSE follow_up_state END,
       follow_up_at = CASE WHEN follow_up_state IN ('queued', 'failed') THEN NULL ELSE follow_up_at END,
       updated_at = now()
     WHERE stage = 'emailed' AND result = 'waiting' AND (lower(email) = $1 OR ($2 <> '' AND domain_key = $2)
       -- the email they gave on a phone call counts too
       OR id IN (SELECT company_id FROM company_calls WHERE company_id IS NOT NULL AND lower(contact_email) = $1))
     RETURNING id, name`,
    [email, ownDomain, iso(when)]
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name || 'A company') }));
}

/* ---------- autopilot ---------- */

/** Companies found by autopilot searches that are ready and were not yet looked at by autopilot. */
export async function takeAutopilotReady(limit: number): Promise<string[]> {
  // Marked in the same statement, so a company that may not be emailed is not looked at again every few minutes.
  const { rows } = await db().query(
    `UPDATE companies SET auto_queued_at = now()
     WHERE id IN (
       SELECT c.id FROM companies c JOIN company_searches s ON s.id = c.search_id AND s.autopilot
       WHERE c.stage = 'to_send' AND c.send_state = 'none' AND c.auto_queued_at IS NULL AND c.site_status = 'read'
         AND c.email <> '' AND NOT c.put_aside AND NOT c.unsubscribed AND c.bounced_at IS NULL
       ORDER BY c.id LIMIT $1
     )
     RETURNING id`,
    [limit]
  );
  return rows.map((r) => String(r.id));
}
