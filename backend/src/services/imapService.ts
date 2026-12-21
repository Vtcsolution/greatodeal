import { ImapFlow, FetchMessageObject } from 'imapflow';
import { simpleParser } from 'mailparser';
import Contact from '../models/ContactModel';
import MailMessage, { MailFolder } from '../models/MailMessage';
import MailboxState from '../models/MailboxState';
import { notify } from '../utils/notify';
import { emitToAdmins } from './../utils/socket';
import { sendWhatsAppAlert } from '../utils/whatsapp';
import { pgConfigured } from '../config/pg';
import { markCompanyReplied } from './companyFinder/pgOutreach';
import { looksAutomatic, draftDue, isAutomaticMail, replyIn } from './companyFinder/dealDesk';
import { withoutQuote } from './companyFinder/mailThread';
import { MailReaderStatus, plainMailError, shouldAlert, RECENT_REPLY_MS } from './mailReaderStatus';

// On the very first poll ever for a folder, fetch this many of the most
// recent existing messages instead of starting from a blank slate — a
// restart resuming from persisted state never hits this path again.
// Big enough to cover the replies of a few weeks of company emails.
const INITIAL_BACKFILL_COUNT = 300;

// A check that takes longer than this is stopped, so one hung connection can
// never stop all later checks (before, it left the reader silent for good).
const CHECK_TIMEOUT_MS = 4 * 60 * 1000;

const IMAP_HOST = process.env.IMAP_HOST || (process.env.EMAIL_HOST || '').replace(/^smtp\./, 'imap.') || 'imap.hostinger.com';
const IMAP_PORT = Number(process.env.IMAP_PORT) || 993;
const IMAP_USER = process.env.IMAP_USER || process.env.EMAIL_USER;
const IMAP_PASS = process.env.IMAP_PASS || process.env.EMAIL_PASS;
const IMAP_ENABLED = process.env.IMAP_ENABLED !== 'false' && !!IMAP_USER && !!IMAP_PASS;
const POLL_INTERVAL_MS = Number(process.env.IMAP_POLL_INTERVAL_MS) || 2 * 60 * 1000; // 2 minutes

interface FolderConfig {
  candidates: string[];
  folder: MailFolder;
}

// Different providers name these folders differently; Hostinger (Dovecot) typically
// uses these. We try each candidate in order and use the first one that opens.
const FOLDER_CONFIGS: FolderConfig[] = [
  { candidates: ['INBOX'], folder: 'inbox' },
  { candidates: ['Junk', 'Spam', 'INBOX.Junk', 'INBOX.Spam', 'Junk E-mail'], folder: 'spam' },
  { candidates: ['Sent', 'INBOX.Sent', 'Sent Items', 'Sent Messages'], folder: 'sent' },
];

let polling = false;
let started = false;
let current: Promise<void> | null = null;
let alerted = false;
// folders read again from the start in this server run (see processFolder)
const reread = new Set<string>();

const status: MailReaderStatus = {
  enabled: IMAP_ENABLED,
  account: IMAP_USER || '',
  server: `${IMAP_HOST}:${IMAP_PORT}`,
  checking: false,
  lastTryAt: null,
  lastOkAt: null,
  lastError: IMAP_ENABLED ? '' : 'Mail reading is off: no mailbox login is set on the server (IMAP_USER and IMAP_PASS, or EMAIL_USER and EMAIL_PASS).',
  lastErrorAt: null,
  failingSince: null,
  lastNew: 0,
  savedSinceStart: 0,
  saveErrors: 0,
};

export const mailReaderStatus = (): MailReaderStatus => ({ ...status, checking: polling });

const openFirstAvailable = async (client: ImapFlow, candidates: string[]) => {
  for (const name of candidates) {
    try {
      const box = await client.mailboxOpen(name);
      return { name, box };
    } catch {
      // try next candidate
    }
  }
  return null;
};

const processFolder = async (client: ImapFlow, config: FolderConfig): Promise<void> => {
  const opened = await openFirstAvailable(client, config.candidates);
  if (!opened) return; // folder doesn't exist on this account, skip silently

  const key = config.folder;
  const state = await MailboxState.findOne({ folder: key });
  let isBackfill = !state;
  let lastUid = state?.lastUid;

  // The reader has a place in this folder but not one email of it is saved
  // (mail lost in a move of the database, or saving failed): read the recent
  // mail again, once per server run. Emails already saved are skipped.
  if (state && !reread.has(key) && (await MailMessage.countDocuments({ folder: key })) === 0) {
    reread.add(key);
    lastUid = undefined;
    isBackfill = true;
  }

  if (lastUid === undefined) {
    // True first run ever for this folder (no persisted state) — backfill a
    // bounded window of recent messages instead of either dumping the whole
    // mailbox history or skipping everything. Every run after this resumes
    // from the persisted UID, restart or not.
    const uidNext = opened.box.uidNext || 1;
    lastUid = Math.max(uidNext - 1 - INITIAL_BACKFILL_COUNT, 0);
  }

  if (opened.box.uidNext <= lastUid + 1) {
    await MailboxState.updateOne({ folder: key }, { $set: { lastUid } }, { upsert: true });
    return; // nothing new
  }

  const range = `${lastUid + 1}:*`;
  const messages: FetchMessageObject[] = [];
  for await (const msg of (client as any).fetch(range, { envelope: true, source: true, uid: true }, { uid: true })) { // the range is in UIDs: without this, mail is missed once anything was ever deleted
    messages.push(msg);
  }

  for (const msg of messages) {
    if (!msg.uid || msg.uid <= lastUid) continue;
    lastUid = Math.max(lastUid, msg.uid);

    try {
      const parsed = msg.source ? await simpleParser(msg.source) : null;
      const fromAddr = msg.envelope?.from?.[0]?.address?.toLowerCase() || parsed?.from?.value?.[0]?.address?.toLowerCase() || '';
      const fromName = msg.envelope?.from?.[0]?.name || parsed?.from?.value?.[0]?.name || '';
      const toAddr = msg.envelope?.to?.[0]?.address || '';
      const subject = msg.envelope?.subject || parsed?.subject || '(no subject)';
      const date = msg.envelope?.date || parsed?.date || new Date();
      const messageId = msg.envelope?.messageId || parsed?.messageId;

      // Avoid duplicate storage on re-runs
      if (messageId) {
        const exists = await MailMessage.findOne({ messageId, folder: key });
        if (exists) continue;
      }

      const contact = fromAddr ? await Contact.findOne({ email: new RegExp(`^${fromAddr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }) : null;

      const mailDoc = await MailMessage.create({
        folder: key,
        uid: msg.uid,
        messageId,
        inReplyTo: msg.envelope?.inReplyTo,
        from: fromAddr,
        fromName,
        to: toAddr,
        subject,
        textBody: parsed?.text,
        htmlBody: typeof parsed?.html === 'string' ? parsed.html : undefined,
        date,
        contactId: contact?._id,
      });
      status.lastNew += 1;
      status.savedSinceStart += 1;

      // "Find companies": a reply from a company we emailed marks it as replied.
      // A reply that fell into Junk counts too.
      // An out-of-office, "we got your message" or bounce is kept, but is not a reply from a person.
      const plainText = parsed?.text || String(parsed?.html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, '');
      const automatic = isAutomaticMail(subject, fromAddr, parsed?.headers as any) || looksAutomatic(subject, withoutQuote(plainText));
      // older mail read now still counts when a company replied in the last two weeks
      const recent = Date.now() - new Date(date).getTime() < RECENT_REPLY_MS;
      const when = date instanceof Date ? date : new Date(date);
      let companies: Array<{ id: number; name: string }> = [];
      let deals: Array<{ id: number; name: string }> = [];
      if ((key === 'inbox' || key === 'spam') && fromAddr && pgConfigured() && !automatic) {
        companies = await markCompanyReplied(fromAddr, when).catch((err) => {
          console.error('Company reply check error:', err?.message || err);
          return [];
        });
        // Deal desk: the answer is written now (older mail found on a re-read waits for the admin)
        if (!isBackfill || recent) {
          const text = withoutQuote(parsed?.text || String(parsed?.html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ''));
          deals = await replyIn({ from: fromAddr, subject, text, at: when, messageId, live: !isBackfill }).catch((err) => {
            console.error('Deal desk reply error:', err?.message || err);
            return [];
          });
          if (deals.length) draftDue().catch((err) => console.error('Deal desk draft error:', err?.message || err));
        }
      }
      const ours = !!IMAP_USER && fromAddr === IMAP_USER.toLowerCase(); // our own form emails land in our own inbox: the form already told the admin

      if (!isBackfill) emitToAdmins('mail:new', { folder: key, id: mailDoc._id, from: fromAddr, subject, date });

      if (deals.length) {
        // the deal desk rings the bell itself, with what they said and the answer ready
      } else if (automatic) {
        // no bell for automatic mail
      } else if (companies.length && (!isBackfill || recent)) {
        // a company we emailed wrote back: said by name, and the bell opens the conversation with it
        for (const c of companies) {
          await notify('email_replied', `${c.name} replied to your email`, `"${subject}" from ${fromAddr}. Open it to read and answer.`, undefined, { companyId: String(c.id), subject, from: fromAddr });
        }
        sendWhatsAppAlert(`📧 *${companies[0].name}* replied to your email\nSubject: ${subject}\nFrom: ${fromAddr}`);
      } else if (ours) {
        // nothing: the admin was already told when the form was sent
      } else if (key === 'inbox' && contact) {
        // every answer of a lead is said, also after the admin has written back to them
        contact.status = 'replied';
        contact.repliedAt = date instanceof Date ? date : new Date(date);
        contact.followUpEnabled = false;
        contact.nextFollowUpAt = null;
        await contact.save();
        // Backfilled history is real state (a lead genuinely did reply) but
        // shouldn't ring the bell for something that may have happened weeks
        // before this feature existed.
        if (!isBackfill) {
          await notify('email_replied', 'Lead replied to your email', `${contact.fullName} replied: "${subject}"`, contact._id as any, {
            subject,
            from: fromAddr,
          });
          sendWhatsAppAlert(`📧 *${contact.fullName}* replied to your email\nSubject: ${subject}\nFrom: ${fromAddr}`);
        }
      } else if (key === 'inbox' && !isBackfill) {
        await notify('new_mail', 'New message received', `New email from ${fromName || fromAddr}: "${subject}"`, contact?._id as any, {
          subject,
          from: fromAddr,
        });
        sendWhatsAppAlert(`📧 New email from *${fromName || fromAddr}*\nSubject: ${subject}`);
      }
    } catch (err) {
      console.error('IMAP message processing error:', err);
      status.saveErrors += 1;
      status.lastError = `An email was read but could not be saved: ${((err as Error)?.message || 'unknown error').slice(0, 200)}`;
      status.lastErrorAt = new Date().toISOString();
    }
  }

  await MailboxState.updateOne({ folder: key }, { $set: { lastUid } }, { upsert: true });
};

/** Tells the team on the bell (and WhatsApp) when reading stops, and when it works again. */
async function tellAboutReading(ok: boolean): Promise<void> {
  if (ok) {
    if (!alerted) return;
    alerted = false;
    await notify('new_mail', 'Mail reading works again', 'Replies are coming into the Mailbox again. Replies that came while it was stopped are read now.', undefined, { kind: 'mail_reader' });
    return;
  }
  if (!shouldAlert(status.failingSince, alerted, Date.now())) return;
  alerted = true;
  await notify('new_mail', 'Mail reading has stopped', `${status.lastError} Until this is fixed, replies from companies do not show in the admin.`, undefined, { kind: 'mail_reader' });
  sendWhatsAppAlert(`Greatodeal: mail reading has stopped. ${status.lastError}`);
}

async function runCheck(): Promise<void> {
  const client = new ImapFlow({
    host: IMAP_HOST,
    port: IMAP_PORT,
    secure: IMAP_PORT === 993,
    auth: { user: IMAP_USER as string, pass: IMAP_PASS as string },
    logger: false,
  });
  // without a listener, a connection error event would take the whole server down
  (client as any).on('error', (err: Error) => console.error('IMAP connection error:', err?.message || err));

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try { (client as any).close(); } catch { /* ignore */ }
      reject(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }));
    }, CHECK_TIMEOUT_MS);
  });

  try {
    await Promise.race([
      (async () => {
        await client.connect();
        for (const config of FOLDER_CONFIGS) {
          await processFolder(client, config);
        }
      })(),
      timeout,
    ]);
    status.lastOkAt = new Date().toISOString();
    status.failingSince = null;
    // a save error from this same check stays on show; a connection error from before is cleared
    if (!status.lastErrorAt || status.lastErrorAt < (status.lastTryAt || '')) status.lastError = '';
    await tellAboutReading(true);
  } catch (err) {
    console.error('IMAP polling error (mailbox/reply detection):', (err as Error).message);
    status.lastError = plainMailError(err, status.server);
    status.lastErrorAt = new Date().toISOString();
    status.failingSince = status.failingSince || status.lastTryAt;
    await tellAboutReading(false);
  } finally {
    if (timer) clearTimeout(timer);
    try {
      await client.logout();
    } catch {
      /* ignore */
    }
  }
}

export const pollMailbox = async (): Promise<void> => {
  if (!IMAP_ENABLED) return;
  if (polling && current) return current;
  polling = true;
  status.lastTryAt = new Date().toISOString();
  status.lastNew = 0;
  current = runCheck().finally(() => {
    polling = false;
    current = null;
  });
  return current;
};

/** Reads the mailbox now (or waits for the check already running) and says how it went. */
export const checkMailboxNow = async (): Promise<MailReaderStatus> => {
  await pollMailbox().catch(() => undefined);
  return mailReaderStatus();
};

export const startImapPolling = (): void => {
  if (started) return;
  started = true;

  if (!IMAP_ENABLED) {
    console.log('✉️  IMAP mailbox polling disabled — set IMAP_HOST/IMAP_USER/IMAP_PASS (or EMAIL_USER/EMAIL_PASS) in .env to enable reply detection and the mailbox.');
    return;
  }

  console.log(`✉️  IMAP mailbox polling enabled (${IMAP_HOST}:${IMAP_PORT}, every ${POLL_INTERVAL_MS / 1000}s)`);
  setInterval(() => {
    pollMailbox().catch(err => console.error('IMAP poll cycle error:', err));
  }, POLL_INTERVAL_MS);
  // Kick off an initial poll shortly after boot
  setTimeout(() => pollMailbox().catch(err => console.error('IMAP initial poll error:', err)), 10_000);
};
