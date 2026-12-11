import test from 'node:test';
import assert from 'node:assert/strict';
import { nextDue, pickDuePlace, RESEARCH_EVERY_MS } from '../autopilot';

const now = new Date('2026-03-03T10:00:00Z');
const at = (iso: string) => new Date(iso);

test('autopilot: takes one due place, never-searched first, then the longest waiting', () => {
  const places = [
    { id: 'later', dueAt: at('2026-03-10T00:00:00Z') },
    { id: 'due', dueAt: at('2026-03-02T00:00:00Z') },
    { id: 'older', dueAt: at('2026-03-01T00:00:00Z') },
    { id: 'new', dueAt: null },
  ];
  assert.equal(pickDuePlace(places, now)!.id, 'new');
  assert.equal(pickDuePlace(places.slice(0, 3), now)!.id, 'older');
  assert.equal(pickDuePlace(places.slice(0, 1), now), null);
  assert.equal(pickDuePlace([], now), null);
});

test('autopilot: a place comes round again after two weeks, a busy search after half an hour', () => {
  assert.equal(nextDue(true, now).getTime() - now.getTime(), RESEARCH_EVERY_MS);
  assert.equal(RESEARCH_EVERY_MS, 14 * 24 * 60 * 60 * 1000);
  assert.equal(nextDue(false, now).toISOString(), '2026-03-03T10:30:00.000Z');
});
