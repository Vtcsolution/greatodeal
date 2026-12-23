/**
 * What the inbox reader is doing, so the admin can see it instead of an empty
 * Mailbox. Kept apart from the reader itself so it can be tested without a
 * mail server.
 */

export interface MailReaderStatus {
  enabled: boolean;
  account: string; // the mailbox that is read (never the password)
  server: string;
  checking: boolean;
  lastTryAt: string | null;
  lastOkAt: string | null;
  lastError: string; // in plain words; empty when the last check worked
  lastErrorAt: string | null;
  failingSince: string | null;
  lastNew: number; // emails saved by the last check
  savedSinceStart: number;
  saveErrors: number; // emails read but not saved since the server started
  bouncesMoved?: number; // delivery notices moved out of the Inbox since the server started
  bounceError?: string; // why moving them failed, if it did
}

/** A mail-server error, said in plain words with what to do. */
export function plainMailError(err: unknown, server: string): string {
  const e = (err || {}) as { message?: string; code?: string; responseText?: string; authenticationFailed?: boolean; serverResponseCode?: string };
  const text = `${e.code || ''} ${e.serverResponseCode || ''} ${e.responseText || ''} ${e.message || ''}`;
  if (e.authenticationFailed || /AUTHENTICATIONFAILED|invalid credentials|login failed|authentication failed|\bAUTH\b.*fail/i.test(text)) {
    return 'The mailbox refused the login: the email password on the server is wrong or was changed. Put the right password in the server .env (IMAP_PASS, or EMAIL_PASS when IMAP_PASS is not set) and restart the site.';
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return `The mail server name ${server} could not be found. Check IMAP_HOST in the server .env.`;
  if (/ECONNREFUSED/i.test(text)) return `The mail server ${server} refused the connection. Check IMAP_HOST and IMAP_PORT (993) in the server .env.`;
  if (/ETIMEDOUT|timed? ?out|ECONNRESET|socket hang up|EPIPE/i.test(text)) return `The mail server ${server} did not answer in time. If this keeps happening, the server may be blocking port 993.`;
  if (/certificate|self[- ]signed|TLS|SSL/i.test(text)) return `The secure connection to ${server} failed (${(e.message || '').slice(0, 120)}).`;
  return `Reading the mailbox failed: ${(e.message || 'unknown error').slice(0, 200)}`;
}

/** How long reading may fail before the team is told on the bell. */
export const ALERT_AFTER_MS = 20 * 60 * 1000;

/** Whether to tell the team now: failing long enough, and not told yet. */
export function shouldAlert(failingSince: string | null, alerted: boolean, now: number): boolean {
  return !!failingSince && !alerted && now - new Date(failingSince).getTime() >= ALERT_AFTER_MS;
}

/** A reply read from older mail (first read, or read again) still rings the bell when it is this recent. */
export const RECENT_REPLY_MS = 14 * 24 * 60 * 60 * 1000;
