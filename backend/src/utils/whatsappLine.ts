/**
 * Every email that goes to someone outside Greatodeal ends with our WhatsApp number, so they can
 * reach us at once. The number is the one in Replies & Deals settings (deal_settings.whatsapp),
 * else OUR_WHATSAPP from .env, else the company number. An email that already shows it is left alone.
 */
import { db } from '../config/pg';

export const DEFAULT_OUR_WHATSAPP = '923011060841';
const OWN_DOMAINS = ['greatodeal.com', 'greatodeal.tech'];
const FOOTER_HTML = '<div style="font-size:12px;color:#6b7280;border-top';

let cached: { number: string; at: number } | null = null;

export async function ourWhatsapp(): Promise<string> {
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.number;
  let number = '';
  try {
    number = String((await db().query('SELECT whatsapp FROM deal_settings WHERE id = 1')).rows[0]?.whatsapp || '');
  } catch {
    /* no Postgres here: use the fallback */
  }
  number = (number || process.env.OUR_WHATSAPP || DEFAULT_OUR_WHATSAPP).replace(/\D/g, '');
  cached = { number, at: Date.now() };
  return number;
}

export function isOutside(to: unknown): boolean {
  const list = (Array.isArray(to) ? to : [to]).map((t) => String((t as any)?.address ?? t ?? '').toLowerCase()).filter(Boolean);
  if (!list.length) return false;
  const own = (process.env.EMAIL_USER || '').toLowerCase();
  return list.some((a) => {
    const addr = (a.match(/<([^>]+)>/)?.[1] || a).trim();
    const domain = addr.split('@')[1] || '';
    return addr !== own && !OWN_DOMAINS.includes(domain);
  });
}

/** Adds the WhatsApp line before the footer (or at the end) of the text and HTML parts. */
export function withWhatsapp<T extends { html?: unknown; text?: unknown }>(mail: T, number: string): T {
  if (!number) return mail;
  const html = typeof mail.html === 'string' ? mail.html : '';
  const text = typeof mail.text === 'string' ? mail.text : '';
  const shown = (s: string) => s.includes(`wa.me/${number}`) || s.replace(/[\s-]/g, '').includes(`+${number}`);
  if (shown(html) || shown(text)) return mail;
  const link = `https://wa.me/${number}`;
  const line = `WhatsApp or call us: +${number} (${link})`;
  const out: any = { ...mail };
  if (text) {
    const at = text.indexOf('\n\n--\n');
    out.text = at >= 0 ? `${text.slice(0, at)}\n\n${line}${text.slice(at)}` : `${text.replace(/\s+$/, '')}\n\n${line}\n`;
  }
  if (html) {
    const block = `<p style="margin:16px 0 0">WhatsApp or call us: <a href="${link}">+${number}</a></p>\n`;
    const at = html.indexOf(FOOTER_HTML);
    const pixel = html.search(/<img [^>]*width="1" height="1"/);
    out.html = at >= 0 ? `${html.slice(0, at)}${block}${html.slice(at)}`
      : pixel >= 0 ? `${html.slice(0, pixel)}${block}${html.slice(pixel)}`
      : `${html}${block}`;
  }
  return out as T;
}
