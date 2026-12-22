import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findContacts } from '../contactShare';

test('their phone, other email and profile links are found; ours, dates and the quote are not', () => {
  const text = [
    'Sounds good. Call me on 07700 900123 or my partner at +1 (604) 555-0199.',
    'Email jane@clinic.example too, or book: https://calendly.com/jane/15min',
    'LinkedIn: https://www.linkedin.com/in/jane-doe-123.',
    'We are closed 2026-12-24 to 2027-01-02. Ref 1234.',
    'Our WhatsApp +92 301 1060841',
    '',
    'On Mon, 21 Dec 2026, Sara <sales@greatodeal.com> wrote:',
    '> call +44 20 7946 0999',
  ].join('\n');
  const c = findContacts(text, { ourNumbers: ['923011060841'], fromAddress: 'Jane <info@clinic.example>' });
  assert.deepEqual(c.phones, ['07700 900123', '+1 (604) 555-0199']);
  assert.deepEqual(c.emails, ['jane@clinic.example']);
  assert.deepEqual(c.links, ['https://calendly.com/jane/15min', 'https://www.linkedin.com/in/jane-doe-123']);
});

test('a plain "thanks, not now" has nothing to share', () => {
  const c = findContacts('Thanks, not right now.\n\n--\nGreatodeal, 16 Jail Rd\nUnsubscribe with one click: https://api.greatodeal.com/u/1', { fromAddress: 'a@b.example' });
  assert.deepEqual(c, { phones: [], emails: [], links: [] });
});
