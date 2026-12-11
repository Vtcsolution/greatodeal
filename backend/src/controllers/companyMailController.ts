import { Request, Response } from 'express';
import { db, pgConfigured } from '../config/pg';
import { ensureFinderSchema } from '../db/finderSchema';
import { pgOutreachStore } from '../services/companyFinder/pgOutreach';
import { recordOpen, resolveClick, unsubscribeByToken } from '../services/companyFinder/outreach';
import { TEST_UNSUB_TOKEN } from './companyFinderController';

/**
 * Public endpoints reached from inside the emails "Find companies" sends:
 * the open picture, the tracked links and the unsubscribe link. No login.
 */

// 1x1 transparent GIF
const TRANSPARENT_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7', 'base64');

const page = (title: string, text: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title></head>
<body style="margin:0;font-family:Arial,Helvetica,sans-serif;background:#f3f4f6;color:#111827">
<div style="max-width:440px;margin:12vh auto;padding:32px;background:#fff;border-radius:12px;text-align:center">
<h1 style="font-size:20px;margin:0 0 12px">${title}</h1>
<p style="font-size:15px;line-height:1.5;color:#4b5563;margin:0">${text}</p>
</div></body></html>`;

export const trackOpen = async (req: Request, res: Response): Promise<void> => {
  // The picture is always answered at once, whatever happens to the count.
  res.set('Content-Type', 'image/gif');
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.send(TRANSPARENT_GIF);
  try {
    if (!pgConfigured()) return;
    await ensureFinderSchema(db());
    await recordOpen(pgOutreachStore, String(req.params.file || '').replace(/\.gif$/i, ''), new Date());
  } catch (err) {
    console.error('companyMail trackOpen error:', err instanceof Error ? err.message : 'unknown');
  }
};

export const trackClick = async (req: Request, res: Response): Promise<void> => {
  try {
    // The destination is looked up from the stored email by its two ids. No
    // part of the request is ever used as an address (no open redirect).
    if (pgConfigured()) await ensureFinderSchema(db());
    const url = await resolveClick(pgOutreachStore, String(req.params.trackId || ''), String(req.params.linkId || ''), new Date());
    if (!url) {
      res.status(404).type('html').send(page('Link not found', 'This link is no longer valid.'));
      return;
    }
    res.set('Cache-Control', 'no-store');
    res.redirect(302, url);
  } catch (err) {
    console.error('companyMail trackClick error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).type('html').send(page('Something went wrong', 'Please try again in a moment.'));
  }
};

// One click, no login. Also answers the POST that mail apps send for their own "Unsubscribe" button.
export const unsubscribe = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = String(req.params.token || '');
    if (token === TEST_UNSUB_TOKEN) {
      res.type('html').send(page('This was a test email', 'Nothing was changed. In a real email this link unsubscribes the company with one click.'));
      return;
    }
    await ensureFinderSchema(db());
    const done = await unsubscribeByToken(pgOutreachStore, token, new Date());
    if (!done) {
      res.status(404).type('html').send(page('Link not found', 'This unsubscribe link is not valid. Reply to the email and we will remove you by hand.'));
      return;
    }
    res.type('html').send(page('You are unsubscribed', 'You will not get any more email from Greatodeal. Sorry for the interruption.'));
  } catch (err) {
    console.error('companyMail unsubscribe error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).type('html').send(page('Something went wrong', 'Please try again in a moment, or reply to the email and we will remove you by hand.'));
  }
};
