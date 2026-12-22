import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOutside, withWhatsapp } from '../whatsappLine';

test('outside emails get our WhatsApp line before the footer, once', () => {
  const mail = {
    text: 'Hi Omar,\n\nThanks.\n\nSara\n\n--\nGreatodeal, Lahore\nUnsubscribe with one click: x',
    html: '<div>Hi Omar<br><br>\n<div style="font-size:12px;color:#6b7280;border-top:1px">footer</div><img src="p.gif" width="1" height="1"></div>',
  };
  const out = withWhatsapp(mail, '923011060841');
  assert.match(out.text, /Sara\n\nWhatsApp or call us: \+923011060841 \(https:\/\/wa\.me\/923011060841\)\n\n--\n/);
  assert.ok(out.html.indexOf('wa.me/923011060841') < out.html.indexOf('footer'));
  assert.deepEqual(withWhatsapp(out, '923011060841'), out); // never twice
});

test('an email that already shows the number, or has no footer, is handled', () => {
  const shown = { text: 'Message us on WhatsApp: https://wa.me/923011060841' };
  assert.deepEqual(withWhatsapp(shown, '923011060841'), shown);
  assert.match(withWhatsapp({ html: '<p>Hi</p>' }, '923011060841').html, /<p>Hi<\/p><p[^>]*>WhatsApp or call us: <a href="https:\/\/wa\.me\/923011060841">/);
});

test('only people outside Greatodeal get it', () => {
  assert.ok(isOutside('info@clinic.example'));
  assert.ok(isOutside('"Anna" <anna@shop.example>'));
  assert.ok(!isOutside('zia@greatodeal.com'));
  assert.ok(!isOutside(undefined));
});
