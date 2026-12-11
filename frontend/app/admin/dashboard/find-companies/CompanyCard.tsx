'use client';

import { useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { Mail, Phone } from 'lucide-react';
import { apiMessage, clock, CompanyRow, input, plainButton, primaryButton, siteLabel, siteLink, when, zoneCity } from './shared';

const SOCIAL_LABEL: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', tiktok: 'TikTok', youtube: 'YouTube', x: 'X' };
const SOURCE_LABEL: Record<string, string> = { osm: 'OpenStreetMap', tomtom: 'TomTom', geoapify: 'Geoapify', google: 'Google' };
const badge = (tone: 'green' | 'red' | 'amber' | 'plain') =>
  `inline-flex items-center h-6 px-2 rounded-full border text-xs font-medium whitespace-nowrap ${{
    green: 'border-[#3d8547] text-[#8fd18c]', red: 'border-red-500/40 text-[#e0705f]', amber: 'border-[#c9a13b]/50 text-[#e0c36a]', plain: 'border-[#4d4a40] text-[#e2ded2]',
  }[tone]}`;

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch { /* the browser refused: nothing to do */ }
  };
  return <button onClick={copy} className="h-6 px-2 rounded-full border border-[#4d4a40] text-xs text-[#e2ded2] hover:bg-white/[0.06]">{done ? 'Copied' : 'Copy'}</button>;
}

function missing(row: CompanyRow): string {
  if (!row.signals) return '';
  const gaps = [
    !row.signals.liveChat && 'no live chat',
    !row.signals.booking && 'no online booking',
    !row.signals.whatsappButton && 'no WhatsApp button',
    !row.signals.contactForm && 'no contact form',
  ].filter(Boolean);
  return gaps.join(', ');
}

interface Props {
  row: CompanyRow;
  typeLabel: string;
  ticked: boolean;
  busy: boolean;
  onTick: () => void;
  onSend: () => void;
  onPreview: () => void;
  onPutAside: () => void;
  onDelete: () => void;
  onChanged: () => void;
}

/** One company: how to reach it, when, and what to do next. */
export default function CompanyCard({ row, typeLabel, ticked, busy, onTick, onSend, onPreview, onPutAside, onDelete, onChanged }: Props) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: row.name, email: row.email, phone: row.phone, whatsapp: row.whatsapp });
  const [message, setMessage] = useState(row.whatsappText || '');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const act = async (work: () => Promise<string>) => {
    setError('');
    setNote('');
    try {
      setNote(await work());
      onChanged();
    } catch (err) {
      setError(apiMessage(err, 'That did not work.'));
    }
  };

  const saveEdit = () => act(async () => {
    await companyFinderApi.edit(row.id, form);
    setEditing(false);
    return 'Saved.';
  });

  const waNumber = (row.whatsapp || row.phone).replace(/[^\d]/g, '');
  const socials = Object.entries(row.socials || {}).filter(([, url]) => url);
  const sources = Array.from(new Set((row.sources || []).map(s => SOURCE_LABEL[s.source] || s.source))).join(', ');
  const canEmail = !!row.email && !row.cannotEmail && row.sendState !== 'queued' && row.sendState !== 'sending';
  const gaps = missing(row);

  return (
    <div className="bg-[#201f1a]/60 border border-[#3a372f] rounded-[20px] p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex items-start gap-3 min-w-0">
          <input type="checkbox" checked={ticked} onChange={onTick} className="mt-1.5 accent-[#3d8547]" aria-label={`Tick ${row.name}`} />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-[17px] font-medium text-[#f6f4ee]">{row.name}</span>
              {row.sendState === 'failed' && <span className={badge('red')}>Email failed</span>}
              {row.sendState === 'queued' && <span className={badge('green')}>Waiting to send{row.sendAt ? `: ${when(row.sendAt)}` : ''}</span>}
              {row.sendState === 'sending' && <span className={badge('green')}>Sending now</span>}
              {row.signals?.platform && <span className={badge('plain')}>{row.signals.platform}</span>}
              {row.siteStatus === 'pending' && <span className={badge('plain')}>Reading website</span>}
              {canEmail && row.sendState !== 'failed' && <span className={badge('green')}>Ready to send</span>}
              {row.email && row.cannotEmail && <span className={badge('amber')}>{row.cannotEmail}</span>}
              {!row.email && row.siteStatus !== 'pending' && <span className={badge('amber')}>{waNumber ? 'No email: call or WhatsApp' : 'No contact found'}</span>}
              {row.unsubscribed && <span className={badge('amber')}>Unsubscribed</span>}
              {row.whatsappSentAt && <span className={badge('green')}>WhatsApp sent {when(row.whatsappSentAt)}</span>}
              {row.putAside && <span className={badge('plain')}>Put aside</span>}
            </p>
            <p className="text-[13px] text-[#b3ae9f] mt-0.5">
              {row.website && <a href={siteLink(row.website)} target="_blank" rel="noopener noreferrer nofollow" className="text-[#8fd18c] hover:underline">{siteLabel(row.website)}</a>}
              {[row.website ? '' : null, typeLabel, [row.town, row.country].filter(Boolean).join(', '), sources].filter(v => v !== null && v !== '').map((v, i) => <span key={i}>{(i > 0 || row.website) && ' · '}{v}</span>)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {row.sendState === 'queued'
            ? <button onClick={onSend} disabled={busy} className={plainButton}>Cancel send</button>
            : <button onClick={onSend} disabled={busy || !canEmail} className={primaryButton}>{row.sendState === 'failed' ? 'Try again' : 'Send email'}</button>}
          {row.email && <button onClick={onPreview} className={plainButton}>See email</button>}
          <button onClick={() => setEditing(e => !e)} className={plainButton}>Edit</button>
          {row.website && <button onClick={() => act(async () => { await companyFinderApi.readAgain(row.id); return 'The website will be read again in a few minutes.'; })} className={plainButton}>Read site again</button>}
          <button onClick={onPutAside} disabled={busy} className={plainButton}>{row.putAside ? 'Bring back' : 'Put aside'}</button>
          <button onClick={onDelete} disabled={busy} className={`${plainButton} !text-[#e0705f]`}>Remove</button>
        </div>
      </div>

      {editing ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.4fr_1fr_1fr_auto] gap-2 items-end mt-3">
          {([['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp number']] as const).map(([key, text]) => (
            <div key={key}>
              <label className="block text-xs text-[#b3ae9f] mb-1">{text}</label>
              <input value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} className={input} />
            </div>
          ))}
          <button onClick={saveEdit} className={`${primaryButton} !h-10 !px-4`}>Save</button>
        </div>
      ) : (
        <div className="grid grid-cols-[auto_1fr] sm:grid-cols-[auto_1fr_auto_1fr] gap-x-4 gap-y-1.5 mt-3 px-3 py-2.5 bg-[#141410]/60 border border-[#3a372f]/60 rounded-xl text-[13.5px]">
          <span className="text-[#b3ae9f]">Email</span>
          <span className="flex flex-wrap items-center gap-2 text-[#f6f4ee] break-all">{row.email ? <>{row.email} <CopyButton text={row.email} /></> : <span className="text-[#8c8779]">None found</span>}</span>
          <span className="text-[#b3ae9f]">Phone</span>
          <span className="flex flex-wrap items-center gap-2 text-[#f6f4ee]">{row.phone ? <>{row.phone} <CopyButton text={row.phone} /></> : <span className="text-[#8c8779]">None found</span>}</span>
          <span className="text-[#b3ae9f]">Website</span>
          <span className="break-all">{row.website ? <a href={siteLink(row.website)} target="_blank" rel="noopener noreferrer nofollow" className="text-[#8fd18c] hover:underline">{siteLabel(row.website)}</a> : <span className="text-[#8c8779]">None</span>}</span>
          <span className="text-[#b3ae9f]">Address</span>
          <span className="text-[#f6f4ee]">{row.address || [row.town, row.country].filter(Boolean).join(', ') || <span className="text-[#8c8779]">Unknown</span>}</span>
          {socials.map(([key, url]) => (
            <span key={key} className="contents">
              <span className="text-[#b3ae9f]">{SOCIAL_LABEL[key] || key}</span>
              <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-[#8fd18c] hover:underline break-all">{siteLabel(url)}</a>
            </span>
          ))}
          {gaps && <><span className="text-[#b3ae9f]">Website lacks</span><span className="text-[#f6f4ee] sm:col-span-3">{gaps}</span></>}
        </div>
      )}

      {row.timeZone && (
        <>
          <p className="text-[13px] text-[#b3ae9f] mt-3">Their time now: <span className="font-semibold text-[#f6f4ee]">{clock(new Date(), row.timeZone)}</span> ({zoneCity(row.timeZone)})</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
            <div className="px-3 py-2.5 bg-[#141410]/60 border border-[#3a372f]/60 rounded-xl text-[13px]">
              <p className="flex items-center gap-2 font-semibold text-[#f6f4ee]"><Mail className="w-4 h-4 text-[#8fd18c]" /> Best time to email {row.emailNow && <span className={badge('green')}>Now</span>}</p>
              <p className="text-[#e2ded2] mt-1">{row.emailNow ? 'Right now is a good time.' : `${clock(row.bestEmailAt, row.timeZone)} their time = ${clock(row.bestEmailAt)} your time`}</p>
              <p className="text-[#b3ae9f]">Tuesday to Thursday, 9 am to noon, in their time</p>
            </div>
            <div className="px-3 py-2.5 bg-[#141410]/60 border border-[#3a372f]/60 rounded-xl text-[13px]">
              <p className="flex items-center gap-2 font-semibold text-[#f6f4ee]"><Phone className="w-4 h-4 text-[#8fd18c]" /> Best time to call {row.callNow && row.phone && <span className={badge('green')}>Now</span>}</p>
              <p className="text-[#e2ded2] mt-1">{row.callNow ? 'Right now is a good time.' : `${clock(row.bestCallAt, row.timeZone)} their time = ${clock(row.bestCallAt)} your time`}</p>
              <p className="text-[#b3ae9f]">Tuesday to Thursday, 10 to 11:30 am or 2 to 4 pm, in their time</p>
              {row.phone && <a href={`tel:${row.phone.replace(/[^\d+]/g, '')}`} className="inline-block mt-1 font-semibold text-[#8fd18c] hover:underline">Call {row.phone}</a>}
            </div>
          </div>
        </>
      )}

      {waNumber && (
        <div className="mt-2 px-3 py-2.5 bg-[#141410]/60 border border-[#3a372f]/60 rounded-xl text-[13px]">
          <p className="font-semibold text-[#f6f4ee] mb-1.5">WhatsApp · the message, ready to send{row.whatsapp ? '' : ' (to the phone number, if it is on WhatsApp)'}:</p>
          <textarea value={message} onChange={e => setMessage(e.target.value)} rows={3}
            className="w-full px-3 py-2 bg-[#141410] border border-[#4d4a40] rounded-xl text-[13px] text-[#f6f4ee] outline-none focus:border-[#3d8547]" />
          <div className="flex flex-wrap items-center gap-2 mt-1.5">
            <CopyButton text={message} />
            <a href={`https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-[#8fd18c] hover:underline">Open WhatsApp</a>
            <button onClick={() => act(async () => { await companyFinderApi.setWhatsappSent(row.id, !row.whatsappSentAt); return row.whatsappSentAt ? 'Marked as not sent.' : 'Marked as sent.'; })} className={plainButton}>
              {row.whatsappSentAt ? 'Not sent after all' : 'I sent it'}
            </button>
          </div>
        </div>
      )}

      {row.sendState === 'failed' && <p className="text-[13px] text-[#e0705f] mt-2">Could not send: {row.sendError || 'unknown error'}</p>}
      {row.siteStatus === 'unreachable' && <p className="text-[13px] text-[#b3ae9f] mt-2">The website did not answer. It will be tried again.</p>}
      {row.siteStatus === 'blocked' && <p className="text-[13px] text-[#b3ae9f] mt-2">The website may not be read: {row.siteError}</p>}
      {(note || error) && <p className={`text-[13px] mt-2 ${error ? 'text-[#e0705f]' : 'text-[#8fd18c]'}`}>{error || note}</p>}
    </div>
  );
}
