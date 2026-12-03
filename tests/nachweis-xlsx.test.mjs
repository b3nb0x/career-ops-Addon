import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRows, buildXlsx } from '../nachweis-xlsx.mjs';

const TRACKER = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-11-01 | Alpha & Söhne GmbH | Sachbearbeiter <m/w/d> | 4.1/5 | Applied | ❌ | — | applied 2026-11-03 via E-Mail |
| 2 | 2026-11-02 | Beta AG | Analyst | 3.0/5 | Evaluated | ❌ | — | nicht beworben |
| 3 | 2026-10-20 | Gamma KG | Leitung | 4.5/5 | **Rejected** | ❌ | — | Absage per Mail |
`;

test('only applied rows by default, sorted, with honest date source', () => {
  const rows = buildRows(TRACKER, '');
  assert.deepEqual(rows.map((r) => r.num), [3, 1]);
  assert.equal(rows[1].date, '2026-11-03');
  assert.equal(rows[1].source, 'erfasst');
  assert.match(rows[0].source, /nicht erfasst/);
  assert.equal(rows[0].status, 'Absage');
});

test('--all and date range filter', () => {
  assert.equal(buildRows(TRACKER, '', { all: true }).length, 3);
  assert.deepEqual(buildRows(TRACKER, '', { from: '2026-11-01' }).map((r) => r.num), [1]);
  assert.deepEqual(buildRows(TRACKER, '', { to: '2026-10-31' }).map((r) => r.num), [3]);
});

test('xlsx is a valid zip with escaped XML', () => {
  const buf = buildXlsx({ name: 'Test', range: 'gesamt', created: '02.12.2026' }, buildRows(TRACKER, ''));
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
  const text = buf.toString('utf8');
  assert.ok(text.includes('Alpha &amp; Söhne GmbH'));
  assert.ok(text.includes('Sachbearbeiter &lt;m/w/d&gt;'));
  assert.ok(text.includes('xl/worksheets/sheet1.xml'));
});

test('imported list rows use the tracker date and read kind, interview and rejection from the notes', () => {
  const t = TRACKER + '| 4 | 2026-01-06 | Delta | Fahrer | N/A | Rejected | ❌ | — | imported from bewerbungen.csv; vom Arbeitgeber/HR angesprochen; Gespräch 2026-01-09; Absage 2026-01-12 |\n'
    + '| 5 | 2026-01-07 | Epsilon | Lager | N/A | Discarded | ❌ | — | imported from bewerbungen.csv; selbst beworben |\n';
  const rows = buildRows(t, '');
  const d = rows.find((r) => r.num === 4);
  assert.equal(d.date, '2026-01-06');
  assert.equal(d.source, 'Bewerbungsliste');
  assert.equal(d.kind, 'vom Arbeitgeber angesprochen');
  assert.equal(d.interview, '2026-01-09');
  assert.equal(d.rejected, '2026-01-12');
  // eine zurückgezogene, aber tatsächlich verschickte Bewerbung bleibt im Nachweis
  assert.equal(rows.find((r) => r.num === 5)?.kind, 'Eigeninitiative');
});
