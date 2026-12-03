import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { toCandidate, mergeCandidates, tsvLine } from '../mail.mjs';

const RAW = [
  'From: "Personal Beispiel GmbH" <hr@beispiel.example>',
  'To: me@example.invalid',
  'Subject: =?UTF-8?Q?Einladung_zum_Vorstellungsgespr=C3=A4ch?=',
  'Date: Tue, 01 Dec 2026 10:00:00 +0100',
  'Message-ID: <abc123@beispiel.example>',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Guten Tag,\r\n\r\nwir laden Sie gerne zu einem Gespräch ein.',
].join('\r\n');

test('parsed mail becomes a reply-watch candidate', async () => {
  const c = toCandidate(await simpleParser(RAW));
  assert.equal(c.message_id, '<abc123@beispiel.example>');
  assert.equal(c.from, 'hr@beispiel.example');
  assert.equal(c.subject, 'Einladung zum Vorstellungsgespräch');
  assert.equal(c.date, '2026-12-01');
  assert.equal(c.body_snippet, 'Guten Tag, wir laden Sie gerne zu einem Gespräch ein.');
  assert.equal(c.signal, null);
});

test('merge skips known and repeated message ids', () => {
  const { all, added } = mergeCandidates([{ message_id: 'a' }], [{ message_id: 'a' }, { message_id: 'b' }, { message_id: 'b' }]);
  assert.equal(added, 1);
  assert.deepEqual(all.map((c) => c.message_id), ['a', 'b']);
});

test('tsv fields cannot break the row', () => {
  assert.equal(tsvLine(['a\tb', 'c\nd', null]), 'a b\tc d\t\n');
});

test('nodemailer composer module path used by send exists', async () => {
  const MailComposer = (await import('nodemailer/lib/mail-composer/index.js')).default;
  const raw = await new MailComposer({ from: 'a@example.invalid', to: 'b@example.invalid', subject: 'x', text: 'y' }).compile().build();
  assert.match(raw.toString(), /Subject: x/);
});
