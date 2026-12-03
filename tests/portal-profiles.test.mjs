import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDue, slug } from '../portal-profiles.mjs';

test('never-updated portals come first and are due; interval decides the rest', () => {
  const r = withDue([
    { name: 'A', interval_days: 14, last_updated: '2026-11-30' },
    { name: 'B', interval_days: 14, last_updated: null },
    { name: 'C', interval_days: 14, last_updated: '2026-11-01' },
  ], '2026-12-02');
  assert.deepEqual(r.map((p) => [p.name, p.due]), [['B', true], ['C', true], ['A', false]]);
  assert.equal(r[1].daysLeft, -17);
  assert.equal(r[2].daysLeft, 12);
});

test('slug folds umlauts for file names and lookup', () => {
  assert.equal(slug('BA-Jobbörse'), 'ba-jobboerse');
  assert.equal(slug(' XING '), 'xing');
});
