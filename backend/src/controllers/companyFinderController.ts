import { Request, Response } from 'express';
import { sendPlainEmail } from '../utils/emailService';
import { setAutopilot } from '../services/companyFinder/autopilot';
import { BUSINESS_TYPES, getBusinessType } from '../services/companyFinder/businessTypes';
import { launchSearch, loadKeys, SOURCES } from '../services/companyFinder/launch';
import { loadOutCompany, loadPitchSettings, MAIL_BASE_URL, queueCompanies, retryFollowUpRow, unqueueByIds } from '../services/companyFinder/pgOutreach';
import {
  addPlaceRow, closeStaleSearches, deleteCompanyRow, getCompanyState, getSearch as loadSearch, getSettingsRow, isId, listEmailedRows, listPlaces,
  listToSend, removePlaceRow, removeStoredKey, runningSearchId, saveSettingsRow, saveStoredKey, setPutAsideRow, setResultRow,
} from '../services/companyFinder/pgStore';
import { canDelete, OutCompany, whyNotEmail } from '../services/companyFinder/outreach';
import { buildEmail, DEFAULT_BODY, DEFAULT_FOLLOW_UP, DEFAULT_SUBJECT, pitchFor } from '../services/companyFinder/pitch';
import { encryptSecret } from '../services/companyFinder/secrets';
import {
  addByHand, clearNotEmailed, DEFAULT_WHATSAPP, deskCounts, editCompanyRow, getWhatsappText, listDesk, nextReadyIds, readSiteAgainRow,
  saveWhatsappText, getDailyEmails, saveDailyEmails, sentLastDay, searchPlaceAgainRow, setWhatsappSentRow,
} from '../services/companyFinder/desk';
import { listCities, listCountries, listStates } from '../services/companyFinder/geo';
import { SourceName } from '../services/companyFinder/types';
import { companyThread, sendReply } from '../services/companyFinder/mailThread';
import { PAUSE_BETWEEN_EMAILS_MS } from '../services/companyFinder/workers';

// The unsubscribe link in test emails: it changes nothing when clicked.
export const TEST_UNSUB_TOKEN = '0'.repeat(32);

const RESULTS = ['waiting', 'replied', 'meeting', 'won', 'not_interested'];

const fail = (res: Response, status: number, message: string) => {
  res.status(status).json({ success: false, message });
};
const logError = (where: string, error: unknown) => console.error(`companyFinder ${where} error:`, error instanceof Error ? error.message : 'unknown');
const idList = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter(isId))].slice(0, 500) : []);

/* ---------- search and keys ---------- */

export const getOptions = async (_req: Request, res: Response): Promise<void> => {
  try {
    await closeStaleSearches();
    const keys = await loadKeys();
    res.json({
      success: true,
      data: {
        businessTypes: BUSINESS_TYPES.map((t) => ({ id: t.id, label: t.label })),
        // Keys are never sent back, only whether one is saved.
        sources: SOURCES.map((s) => ({ ...s, ready: !s.needsKey || !!keys[s.id] })),
        runningSearchId: await runningSearchId(),
      },
    });
  } catch (error) {
    logError('getOptions', error);
    fail(res, 500, 'Could not load the settings.');
  }
};

export const saveKey = async (req: Request, res: Response): Promise<void> => {
  try {
    const source = String(req.params.source) as SourceName;
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (!SOURCES.some((s) => s.id === source && s.needsKey)) return fail(res, 400, 'This source does not use a key.');
    if (key.length < 8 || key.length > 300) return fail(res, 400, 'That does not look like a key.');
    await saveStoredKey(source, encryptSecret(key));
    res.json({ success: true });
  } catch (error) {
    logError('saveKey', error);
    fail(res, 500, 'Could not save the key.');
  }
};

export const removeKey = async (req: Request, res: Response): Promise<void> => {
  try {
    const source = String(req.params.source);
    if (!SOURCES.some((s) => s.id === source && s.needsKey)) return fail(res, 400, 'This source does not use a key.');
    await removeStoredKey(source);
    res.json({ success: true });
  } catch {
    fail(res, 500, 'Could not remove the key.');
  }
};

function readPlace(body: any): { type: ReturnType<typeof getBusinessType>; town: string; country: string; radiusKm: number; error: string } {
  const type = getBusinessType(String(body?.businessType || ''));
  const town = String(body?.town || '').trim().slice(0, 80);
  const country = String(body?.country || '').trim().slice(0, 80);
  const radiusKm = Number(body?.radiusKm);
  let error = '';
  if (!type || !town || !country) error = 'Pick a business type, a country and a town.';
  else if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 50) error = 'Distance must be between 1 and 50 km.';
  return { type, town, country, radiusKm, error };
}

export const startSearch = async (req: Request, res: Response): Promise<void> => {
  try {
    const place = readPlace(req.body);
    if (place.error || !place.type) return fail(res, 400, place.error);
    const launched = await launchSearch({ type: place.type, town: place.town, country: place.country, radiusKm: place.radiusKm, wanted: String(req.body?.source || 'all') });
    if (!launched.ok) return fail(res, launched.status, launched.message);
    res.status(202).json({ success: true, data: { searchId: launched.searchId } });
  } catch (error) {
    logError('startSearch', error);
    fail(res, 500, 'Could not start the search.');
  }
};

export const getSearch = async (req: Request, res: Response): Promise<void> => {
  try {
    const search = isId(req.params.id) ? await loadSearch(req.params.id) : null;
    if (!search) return fail(res, 404, 'Search not found.');
    res.json({ success: true, data: search });
  } catch {
    fail(res, 400, 'Search not found.');
  }
};

/* ---------- lists ---------- */

function paging(req: Request) {
  const asked = Number(req.query.pageSize);
  const pageSize = [100, 250, 500].includes(asked) ? asked : 50;
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const q = String(req.query.q || '').trim().slice(0, 100);
  return { pageSize, page, q };
}

// Adds, for each row, the plain-words reason it may not be emailed ('' when it may).
const withReason = (rows: any[]) => rows.map((row) => ({ ...row, cannotEmail: row.email ? whyNotEmail(row as OutCompany, 'first') : '' }));

export const listCompanies = async (req: Request, res: Response): Promise<void> => {
  try {
    const { pageSize, page, q } = paging(req);
    // The working list: each row also carries its local time, best times and WhatsApp message.
    if (req.query.desk === '1') {
      const country = String(req.query.country || '').trim().slice(0, 80);
      const { rows, total } = await listDesk({ filter: String(req.query.filter || 'to_send'), country, q, page, pageSize }, await getWhatsappText());
      res.json({ success: true, data: { rows: withReason(rows), total, page, pageSize } });
      return;
    }
    const { rows, total, counts } = await listToSend(String(req.query.filter || 'all'), q, page, pageSize);
    res.json({ success: true, data: { rows: withReason(rows), total, page, pageSize, counts } });
  } catch (error) {
    logError('listCompanies', error);
    fail(res, 500, 'Could not load the companies.');
  }
};

export const listEmailed = async (req: Request, res: Response): Promise<void> => {
  try {
    const { pageSize, page, q } = paging(req);
    const { rows, total, stats } = await listEmailedRows(String(req.query.filter || 'all'), q, page, pageSize);
    res.json({ success: true, data: { rows, total, page, pageSize, stats } });
  } catch (error) {
    logError('listEmailed', error);
    fail(res, 500, 'Could not load the emailed companies.');
  }
};

export const getCounts = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: { ...(await deskCounts()), sentFrom: process.env.EMAIL_USER || '' } });
  } catch (error) {
    logError('getCounts', error);
    fail(res, 500, 'Could not load the numbers.');
  }
};

/* ---------- countries, states and towns for the pickers ---------- */

export const getGeo = async (req: Request, res: Response): Promise<void> => {
  try {
    const country = String(req.query.country || '');
    const state = String(req.query.state || '');
    if (!country) res.json({ success: true, data: { countries: listCountries() } });
    else if (!state) res.json({ success: true, data: { states: listStates(country) } });
    else res.json({ success: true, data: { cities: listCities(country, state) } });
  } catch (error) {
    logError('getGeo', error);
    fail(res, 500, 'Could not load the places.');
  }
};

/* ---------- one company ---------- */

export const editCompany = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Company not found.');
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const problem = await editCompanyRow(req.params.id, { name: text(req.body?.name), email: text(req.body?.email), phone: text(req.body?.phone), whatsapp: text(req.body?.whatsapp) });
    if (problem) return fail(res, 400, problem);
    res.json({ success: true });
  } catch (error) {
    logError('editCompany', error);
    fail(res, 500, 'Could not save the company.');
  }
};

export const readSiteAgain = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id) || !(await readSiteAgainRow(req.params.id))) return fail(res, 400, 'This company has no website to read.');
    res.json({ success: true });
  } catch (error) {
    logError('readSiteAgain', error);
    fail(res, 500, 'Could not start reading the website.');
  }
};

export const setWhatsappSent = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id) || !(await setWhatsappSentRow(req.params.id, req.body?.sent !== false))) return fail(res, 404, 'Company not found.');
    res.json({ success: true });
  } catch (error) {
    logError('setWhatsappSent', error);
    fail(res, 500, 'Could not save.');
  }
};

export const addCompanyByHand = async (req: Request, res: Response): Promise<void> => {
  try {
    const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
    const countryName = text(req.body?.country, 80);
    const found = listCountries().find((c) => c.name.toLowerCase() === countryName.toLowerCase());
    const outcome = await addByHand({
      website: text(req.body?.website, 300), name: text(req.body?.name, 200), email: text(req.body?.email, 200), phone: text(req.body?.phone, 40),
      country: found?.name || countryName, countryCode: found?.code || '',
    });
    if (outcome === 'duplicate') return fail(res, 400, 'This company is already saved.');
    if (outcome !== 'added') return fail(res, 400, outcome);
    res.json({ success: true });
  } catch (error) {
    logError('addCompanyByHand', error);
    fail(res, 500, 'Could not add the company.');
  }
};

export const clearCompanies = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: { removed: await clearNotEmailed() } });
  } catch (error) {
    logError('clearCompanies', error);
    fail(res, 500, 'Could not clear the list.');
  }
};

/** Puts the next ready companies in the queue, each for its own best time. */
export const sendNext = async (req: Request, res: Response): Promise<void> => {
  try {
    const count = [25, 50, 100].includes(Number(req.body?.count)) ? Number(req.body.count) : 50;
    if (!(await loadPitchSettings()).postalAddress.trim()) return fail(res, 400, 'Add your postal address in the email settings first. Every email must show it.');
    const ids = await nextReadyIds(count);
    if (ids.length === 0) return fail(res, 400, 'No company is ready to send right now.');
    const result = await queueCompanies(ids, { mode: 'best', followUp: req.body?.followUp !== false, by: 'admin' });
    res.json({ success: true, data: result });
  } catch (error) {
    logError('sendNext', error);
    fail(res, 500, 'Could not queue the emails.');
  }
};

export const searchPlaceAgain = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.placeId) || !(await searchPlaceAgainRow(req.params.placeId))) return fail(res, 404, 'Place not found.');
    res.json({ success: true });
  } catch (error) {
    logError('searchPlaceAgain', error);
    fail(res, 500, 'Could not start the search.');
  }
};

export const setPutAside = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 400, 'Company not found.');
    const putAside = !!req.body?.putAside;
    await setPutAsideRow(req.params.id, putAside);
    // Putting a company aside also takes it out of the send queue.
    if (putAside) await unqueueByIds([req.params.id]);
    res.json({ success: true });
  } catch {
    fail(res, 400, 'Could not update the company.');
  }
};

export const deleteCompany = async (req: Request, res: Response): Promise<void> => {
  try {
    const company = isId(req.params.id) ? await getCompanyState(req.params.id) : null;
    if (!company) return fail(res, 404, 'Company not found.');
    if (company.unsubscribed) return fail(res, 400, 'This company unsubscribed. It is kept so it is never emailed again.');
    if (!canDelete(company)) return fail(res, 400, 'An emailed company cannot be deleted. It stays on the Emailed page.');
    if (company.sendState === 'queued' || company.sendState === 'sending') return fail(res, 400, 'This company is waiting to be sent. Cancel the send first.');
    // The same rules are in the DELETE itself, in case the row changed in between.
    if (!(await deleteCompanyRow(req.params.id))) return fail(res, 400, 'This company can no longer be deleted.');
    res.json({ success: true });
  } catch (error) {
    logError('deleteCompany', error);
    fail(res, 500, 'Could not delete the company.');
  }
};

export const setResult = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = String(req.body?.result || '');
    if (!isId(req.params.id) || !RESULTS.includes(result)) return fail(res, 400, 'Pick a result.');
    // Any answer also cancels the follow-up.
    if (!(await setResultRow(req.params.id, result))) return fail(res, 404, 'Company not found.');
    res.json({ success: true });
  } catch (error) {
    logError('setResult', error);
    fail(res, 500, 'Could not save the result.');
  }
};

export const retryFollowUp = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Company not found.');
    if (!(await retryFollowUpRow(req.params.id))) return fail(res, 400, 'There is no failed follow-up to retry.');
    res.json({ success: true });
  } catch (error) {
    logError('retryFollowUp', error);
    fail(res, 500, 'Could not retry the follow-up.');
  }
};

/* ---------- the pitch email ---------- */

export const getSettings = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [s, pitch, places] = await Promise.all([getSettingsRow(), loadPitchSettings(), listPlaces()]);
    res.json({
      success: true,
      data: {
        subject: pitch.subject || DEFAULT_SUBJECT,
        body: pitch.body || DEFAULT_BODY,
        followUpBody: pitch.followUpBody || DEFAULT_FOLLOW_UP,
        followUpDays: pitch.followUpDays,
        postalAddress: pitch.postalAddress,
        testAddress: process.env.EMAIL_USER || '',
        pauseSeconds: Math.round(PAUSE_BETWEEN_EMAILS_MS / 1000),
        autopilotOn: s.autopilotOn,
        places,
        whatsappText: (await getWhatsappText()) || DEFAULT_WHATSAPP,
        dailyEmails: await getDailyEmails(),
        sentLastDay: await sentLastDay(),
      },
    });
  } catch (error) {
    logError('getSettings', error);
    fail(res, 500, 'Could not load the email settings.');
  }
};

export const saveSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim().slice(0, max) : '');
    const subject = text(req.body?.subject, 150).replace(/\n/g, ' ');
    const body = text(req.body?.body, 3000);
    const followUpBody = text(req.body?.followUpBody, 3000);
    const postalAddress = text(req.body?.postalAddress, 300);
    const followUpDays = Math.round(Number(req.body?.followUpDays));
    if (!subject || !body || !followUpBody) return fail(res, 400, 'The subject and both texts cannot be empty.');
    if (!Number.isFinite(followUpDays) || followUpDays < 2 || followUpDays > 30) return fail(res, 400, 'The follow-up can go out 2 to 30 days after the first email.');
    await saveSettingsRow({ subject, body, followUpBody, postalAddress, followUpDays });
    if (typeof req.body?.whatsappText === 'string') await saveWhatsappText(text(req.body.whatsappText, 1000));
    if (req.body?.dailyEmails !== undefined) {
      const most = Math.round(Number(req.body.dailyEmails));
      await saveDailyEmails(Number.isFinite(most) && most > 0 ? Math.min(most, 100000) : 0);
    }
    res.json({ success: true });
  } catch (error) {
    logError('saveSettings', error);
    fail(res, 500, 'Could not save the email settings.');
  }
};

async function buildFor(id: string, kind: 'first' | 'followup', forTest: boolean) {
  const company = await loadOutCompany(id);
  if (!company) return null;
  const settings = await loadPitchSettings();
  const shown = forTest ? { ...company, unsubToken: TEST_UNSUB_TOKEN } : company;
  // No track id: a preview or a test is never counted as an open or a click.
  const email = buildEmail(shown, { ...pitchFor(shown.businessType, settings), postalAddress: settings.postalAddress || '[Your postal address is missing. Add it in the email settings.]' }, { kind, trackId: '', baseUrl: MAIL_BASE_URL, firstSubject: company.firstSubject });
  return { company, email, hasAddress: !!settings.postalAddress.trim() };
}

export const previewEmail = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = req.query.kind === 'followup' ? 'followup' : 'first';
    const built = isId(req.params.id) ? await buildFor(req.params.id, kind, false) : null;
    if (!built) return fail(res, 404, 'Company not found.');
    const { email, company, hasAddress } = built;
    const cannotEmail = whyNotEmail(company, kind) || (hasAddress ? '' : 'Add your postal address in the email settings first.');
    // The unsubscribe link is shown, but not as a live link: opening it from the preview would unsubscribe the company.
    res.json({ success: true, data: { to: email.to, subject: email.subject, text: email.text.replace(/\/u\/[a-f0-9]+/, '/u/...'), cannotEmail } });
  } catch (error) {
    logError('previewEmail', error);
    fail(res, 500, 'Could not build the preview.');
  }
};

export const sendTest = async (req: Request, res: Response): Promise<void> => {
  try {
    // A test only ever goes to the site's own mailbox, never to the company.
    const to = process.env.EMAIL_USER || '';
    if (!to) return fail(res, 400, 'The site mailbox is not set up, so there is nowhere to send a test.');
    const kind = req.body?.kind === 'followup' ? 'followup' : 'first';
    const built = isId(req.params.id) ? await buildFor(req.params.id, kind, true) : null;
    if (!built) return fail(res, 404, 'Company not found.');
    const { email } = built;
    await sendPlainEmail({ to, subject: `[Test] ${email.subject}`, html: email.html, text: email.text });
    res.json({ success: true, data: { to } });
  } catch (error) {
    logError('sendTest', error);
    fail(res, 502, 'The test email could not be sent. Check the mail settings.');
  }
};

export const sendToCompanies = async (req: Request, res: Response): Promise<void> => {
  try {
    const ids = idList(req.body?.ids);
    const mode = ['now', 'at', 'best'].includes(req.body?.mode) ? (req.body.mode as 'now' | 'at' | 'best') : null;
    if (ids.length === 0 || !mode) return fail(res, 400, 'Tick at least one company and pick when to send.');

    let at: Date | undefined;
    if (mode === 'at') {
      at = new Date(String(req.body?.at || ''));
      const ms = at.getTime();
      if (!Number.isFinite(ms) || ms < Date.now() - 60_000 || ms > Date.now() + 90 * 24 * 60 * 60 * 1000) return fail(res, 400, 'Pick a day and time in the next 90 days.');
    }
    if (!(await loadPitchSettings()).postalAddress.trim()) return fail(res, 400, 'Add your postal address in the email settings first. Every email must show it.');

    const result = await queueCompanies(ids, { mode, at, followUp: !!req.body?.followUp, by: 'admin' });
    res.json({ success: true, data: result });
  } catch (error) {
    logError('sendToCompanies', error);
    fail(res, 500, 'Could not queue the emails.');
  }
};

export const cancelSend = async (req: Request, res: Response): Promise<void> => {
  try {
    const ids = idList(req.body?.ids);
    if (ids.length === 0) return fail(res, 400, 'Tick at least one company.');
    res.json({ success: true, data: { cancelled: await unqueueByIds(ids) } });
  } catch (error) {
    logError('cancelSend', error);
    fail(res, 500, 'Could not cancel.');
  }
};

/* ---------- autopilot ---------- */

export const switchAutopilot = async (req: Request, res: Response): Promise<void> => {
  try {
    const on = req.body?.on === true;
    if (on && !(await loadPitchSettings()).postalAddress.trim()) return fail(res, 400, 'Add your postal address in the email settings first. Every email must show it.');
    const returned = await setAutopilot(on);
    res.json({ success: true, data: { on, returned } });
  } catch (error) {
    logError('switchAutopilot', error);
    fail(res, 500, 'Could not change autopilot.');
  }
};

export const addPlace = async (req: Request, res: Response): Promise<void> => {
  try {
    const place = readPlace(req.body);
    if (place.error || !place.type) return fail(res, 400, place.error);
    const outcome = await addPlaceRow({ businessType: place.type.id, town: place.town, country: place.country, radiusKm: place.radiusKm });
    if (outcome === 'full') return fail(res, 400, 'The list is full (200 places). Remove one first.');
    if (outcome === 'duplicate') return fail(res, 400, 'This place is already on the list.');
    res.json({ success: true });
  } catch (error) {
    logError('addPlace', error);
    fail(res, 500, 'Could not add the place.');
  }
};

export const removePlace = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.placeId)) return fail(res, 404, 'Place not found.');
    await removePlaceRow(req.params.placeId);
    res.json({ success: true });
  } catch (error) {
    logError('removePlace', error);
    fail(res, 500, 'Could not remove the place.');
  }
};

/** The email conversation with one company, like a chat: ours and theirs, in time order. */
export const getCompanyMail = async (req: Request, res: Response): Promise<void> => {
  try {
    const thread = isId(req.params.id) ? await companyThread(Number(req.params.id)) : null;
    if (!thread) return fail(res, 404, 'Company not found.');
    res.json({ success: true, data: thread });
  } catch (error) {
    logError('getCompanyMail', error);
    fail(res, 500, 'Could not load the emails.');
  }
};

/** The admin answers the company from the conversation page. */
export const sendCompanyMail = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, 'Company not found.');
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    const problem = await sendReply(Number(req.params.id), text(req.body?.to), text(req.body?.subject), text(req.body?.body).slice(0, 10000));
    if (problem) return fail(res, 400, problem);
    res.json({ success: true, data: await companyThread(Number(req.params.id)) });
  } catch (error) {
    logError('sendCompanyMail', error);
    fail(res, 500, 'Could not send it.');
  }
};
