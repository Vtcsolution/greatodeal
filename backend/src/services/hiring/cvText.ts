/**
 * The words of a CV file: PDF, Word (.docx), plain text and RTF are read here. Pictures (a CV sent as a
 * photo) are kept for the AI to look at. Anything else is kept as a file for the admin to open.
 */

export type FileKind = 'pdf' | 'docx' | 'text' | 'rtf' | 'image' | 'other';

export function fileKind(name: string, mime: string): FileKind {
  const n = name.toLowerCase();
  const m = (mime || '').toLowerCase();
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (m.includes('wordprocessingml') || n.endsWith('.docx')) return 'docx';
  if (m === 'text/plain' || n.endsWith('.txt') || n.endsWith('.md')) return 'text';
  if (m.includes('rtf') || n.endsWith('.rtf')) return 'rtf';
  if (/^image\/(jpe?g|png|webp)$/.test(m) || /\.(jpe?g|png|webp)$/.test(n)) return 'image';
  return 'other';
}

/** Files worth keeping from an application email (not the logo in someone's signature). */
export function keepFile(name: string, mime: string, size: number, inline: boolean): boolean {
  const kind = fileKind(name, mime);
  if (size <= 0 || size > 15 * 1024 * 1024) return false;
  if (kind === 'image') return !inline && size >= 30 * 1024;
  if (kind === 'other') return /\.(doc|odt|pages|pptx?|key|zip)$/i.test(name);
  return true;
}

function rtfToText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, '\n')
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\'[0-9a-f]{2}/gi, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The text of the file, '' when it has none that can be read (a scanned PDF, a picture, an old .doc). */
export async function fileText(name: string, mime: string, data: Buffer): Promise<string> {
  const kind = fileKind(name, mime);
  try {
    if (kind === 'pdf') {
      // the inner module: the package's index runs a self-test when loaded on its own
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const pdfParse = require('pdf-parse/lib/pdf-parse.js');
      const out = await pdfParse(data);
      return String(out?.text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    if (kind === 'docx') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mammoth = require('mammoth');
      const out = await mammoth.extractRawText({ buffer: data });
      return String(out?.value || '').replace(/\n{3,}/g, '\n\n').trim();
    }
    if (kind === 'text') return data.toString('utf8').trim();
    if (kind === 'rtf') return rtfToText(data.toString('latin1'));
  } catch {
    return '';
  }
  return '';
}
