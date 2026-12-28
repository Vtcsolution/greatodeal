import test from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_AFTER_MS, plainMailError, shouldAlert } from '../mailReaderStatus';

const server = 'imap.example.com:993';

test('a refused login says the password is wrong and where to fix it', () => {
  const said = plainMailError(Object.assign(new Error('Command failed'), { authenticationFailed: true }), server);
  assert.match(said, /refused the login/);
  assert.match(said, /IMAP_PASS/);
  assert.match(plainMailError({ responseText: 'AUTHENTICATIONFAILED Invalid credentials' }, server), /refused the login/);
});

test('connection problems name the mail server', () => {
  assert.match(plainMailError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' }, server), /imap\.example\.com:993 could not be found/);
  assert.match(plainMailError({ code: 'ECONNREFUSED' }, server), /refused the connection/);
  assert.match(plainMailError({ code: 'ETIMEDOUT', message: 'timed out' }, server), /did not answer in time/);
  assert.match(plainMailError(new Error('something odd'), server), /something odd/);
});

test('the team is told once, only after reading has failed for a while', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const since = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(shouldAlert(null, false, now), false, 'working: nothing to tell');
  assert.equal(shouldAlert(since(ALERT_AFTER_MS - 60000), false, now), false, 'a short hiccup is not told');
  assert.equal(shouldAlert(since(ALERT_AFTER_MS), false, now), true);
  assert.equal(shouldAlert(since(ALERT_AFTER_MS * 3), true, now), false, 'told already');
});
