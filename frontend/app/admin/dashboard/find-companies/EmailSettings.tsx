'use client';

import { useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { Check, ChevronDown, ChevronUp, Loader2, Mail } from 'lucide-react';
import { apiMessage, input, label, panel, primaryButton, textarea } from './shared';

export interface FinderSettings {
  subject: string;
  body: string;
  followUpBody: string;
  followUpDays: number;
  postalAddress: string;
  testAddress: string;
  pauseSeconds: number;
  whatsappText: string;
  dailyEmails: number;
  sentLastDay: number;
  autopilotOn: boolean;
  places: Array<{ id: string; businessType: string; town: string; country: string; radiusKm: number; dueAt: string | null; lastRunAt: string | null; lastNote: string }>;
}

/** The pitch email: subject, text, follow-up text and the postal address shown in every footer. */
export default function EmailSettings({ settings, onSaved, startOpen = false }: { settings: FinderSettings; onSaved: () => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen || !settings.postalAddress);
  const [form, setForm] = useState({
    subject: settings.subject,
    body: settings.body,
    followUpBody: settings.followUpBody,
    followUpDays: String(settings.followUpDays),
    postalAddress: settings.postalAddress,
    whatsappText: settings.whatsappText,
    dailyEmails: settings.dailyEmails ? String(settings.dailyEmails) : '',
  });
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setNote('');
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setNote('');
    try {
      await companyFinderApi.saveSettings({ ...form, followUpDays: Number(form.followUpDays), dailyEmails: Number(form.dailyEmails) || 0 });
      setNote('Saved');
      onSaved();
    } catch (err) {
      setError(apiMessage(err, 'Could not save.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`${panel} mb-6`}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between p-4 sm:p-6 text-left">
        <span className="flex items-center gap-3">
          <Mail className="w-5 h-5 text-[#8fd18c]" />
          <span>
            <span className="block text-base font-semibold text-[#f6f4ee]">The email</span>
            <span className="block text-sm text-[#b3ae9f]">
              {settings.postalAddress ? 'Subject, text, follow-up and your postal address.' : 'Add your postal address before you can send.'}
            </span>
          </span>
        </span>
        {open ? <ChevronUp className="w-5 h-5 text-[#b3ae9f]" /> : <ChevronDown className="w-5 h-5 text-[#b3ae9f]" />}
      </button>

      {open && (
        <div className="px-4 sm:px-6 pb-6 space-y-4">
          <p className="text-sm text-[#b3ae9f]">
            Use these words and they are filled in for each company: {'{company}'} {'{town}'} {'{type}'} {'{missing}'}. {'{missing}'} is what the website read found lacking, for example "a live chat".
          </p>
          <div>
            <label className={label}>Subject</label>
            <input value={form.subject} onChange={set('subject')} maxLength={150} className={input} />
          </div>
          <div>
            <label className={label}>First email</label>
            <textarea value={form.body} onChange={set('body')} rows={9} maxLength={3000} className={textarea} />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            <div className="lg:col-span-3">
              <label className={label}>Follow-up (sent once, only when there is no reply)</label>
              <textarea value={form.followUpBody} onChange={set('followUpBody')} rows={6} maxLength={3000} className={textarea} />
            </div>
            <div>
              <label className={label}>Days before the follow-up</label>
              <input type="number" min={2} max={30} value={form.followUpDays} onChange={set('followUpDays')} className={input} />
            </div>
          </div>
          <div>
            <label className={label}>Your postal address (shown at the bottom of every email, with the unsubscribe link)</label>
            <textarea value={form.postalAddress} onChange={set('postalAddress')} rows={2} maxLength={300} placeholder="Street, city, postcode, country" className={textarea} />
          </div>
          <div>
            <label className={label}>WhatsApp message (you send it by hand from each company's card; {'{company}'} {'{town}'} {'{type}'} {'{missing}'} are filled in)</label>
            <textarea value={form.whatsappText} onChange={set('whatsappText')} rows={3} maxLength={1000} className={textarea} />
          </div>
          <div className="max-w-md">
            <label className={label}>Most emails in 24 hours (empty: no limit)</label>
            <input type="number" min={0} value={form.dailyEmails} onChange={set('dailyEmails')} placeholder="No limit" className={input} />
            <p className="mt-1.5 text-sm text-[#b3ae9f]">
              Your mailbox plan has its own limit. Keep this a little under it, or the mailbox can be blocked. When it is reached, the rest wait and go out later.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={save} disabled={saving} className={primaryButton}>
              {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save
            </button>
            {note && <span className="flex items-center gap-1.5 text-sm text-[#8fd18c]"><Check className="w-4 h-4" />{note}</span>}
            {error && <span className="text-sm text-red-300">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
