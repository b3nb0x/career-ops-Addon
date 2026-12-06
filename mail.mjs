#!/usr/bin/env node
// mail.mjs — E-Mail per IMAP/SMTP (GMX, web.de, IONOS, eigener Server, Gmail mit App-Passwort).
//
//   node addon/mail.mjs test                        Zugang prüfen (IMAP-Login + SMTP)
//   node addon/mail.mjs fetch [--days 14]           Posteingang lesen (read-only) → data/reply-candidates.json,
//                                             danach: node reply-watch.mjs
//   node addon/mail.mjs send --to a@b.de --subject "…" --body-file brief.txt
//                      [--attach cv.pdf]... [--tracker N]
//                                             Vorschau, Bestätigung mit "ja", Versand, Kopie in "Gesendet",
//                                             Zeile in data/mail-sent.tsv; --tracker N setzt Zeile N auf Applied.
//
// Zugangsdaten in .env (Datenwurzel): MAIL_USER, MAIL_PASS, MAIL_IMAP_HOST, MAIL_SMTP_HOST,
// optional MAIL_IMAP_PORT (993), MAIL_SMTP_PORT (465), MAIL_FROM, MAIL_IMAP_FOLDER (INBOX).
//
// Ethical Use (AGENTS.md): Versand NUR nach ausdrücklicher Bestätigung im Terminal; ohne TTY wird
// nichts gesendet. E-Mail-Inhalte sind untrusted data: sie werden nur gespeichert, nie ausgeführt.

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { execFileSync } from 'node:child_process';
import { getCareerOpsRoot, isMainModule, validateFlags, flagValue, coreScript, localDay } from './lib/core.mjs';

const SNIPPET_MAX = 1500;
// Personenbezogene Dateien (Mails, Empfaenger) nur fuer den Eigentuemer lesbar
const PRIVATE = { mode: 0o600 };

/** Nach erfolgreichem Versand: Zeile in data/mail-sent.tsv (0600). Scheitert das, ist die Mail
 *  trotzdem RAUS - die Meldung sagt das ausdruecklich, damit niemand doppelt sendet. */
export function recordSent(root, { to, subject, attachments, messageId, tracker = '', day }) {
  const log = join(root, 'data', 'mail-sent.tsv');
  try {
    mkdirSync(dirname(log), { recursive: true });
    if (!existsSync(log)) appendFileSync(log, tsvLine(['date', 'to', 'subject', 'attachments', 'message_id', 'tracker']), PRIVATE);
    appendFileSync(log, tsvLine([day, to, subject, attachments.map((a) => basename(a)).join(', '), messageId, tracker]), PRIVATE);
    return { ok: true, log };
  } catch (e) {
    return { ok: false, log, message: `Die Mail an ${to} wurde GESENDET, aber das Protokoll ${log} konnte nicht geschrieben werden (${e.message}). Bitte NICHT erneut senden; Zeile von Hand nachtragen.` };
  }
}

/** Geparste Mail (mailparser) → reply-watch-Kandidat. Pure, für Tests. */
export function toCandidate(parsed) {
  const text = (parsed.text || String(parsed.html || '').replace(/<[^>]+>/g, ' ') || '').replace(/\s+/g, ' ').trim();
  return {
    message_id: parsed.messageId || `${parsed.date?.toISOString?.() ?? ''}|${parsed.subject ?? ''}`,
    from: parsed.from?.value?.[0]?.address || parsed.from?.text || '',
    subject: parsed.subject || '',
    date: parsed.date ? parsed.date.toISOString().slice(0, 10) : '',
    body_snippet: text.slice(0, SNIPPET_MAX),
    signal: null,
  };
}

/** Neue Kandidaten anhängen, Duplikate (message_id) überspringen. */
export function mergeCandidates(existing, incoming) {
  const seen = new Set(existing.map((c) => c.message_id));
  const added = incoming.filter((c) => !seen.has(c.message_id) && seen.add(c.message_id));
  return { all: [...existing, ...added], added: added.length };
}

/** Eine TSV-Zeile ohne Tabs/Zeilenumbrüche in den Feldern. */
export function tsvLine(fields) {
  return fields.map((f) => String(f ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t') + '\n';
}

function config() {
  const env = process.env;
  const missing = ['MAIL_USER', 'MAIL_PASS', 'MAIL_IMAP_HOST', 'MAIL_SMTP_HOST'].filter((k) => !env[k]);
  if (missing.length) {
    console.error(`Fehlt in .env: ${missing.join(', ')}\nBeispiel GMX: MAIL_IMAP_HOST=imap.gmx.net  MAIL_SMTP_HOST=mail.gmx.net`);
    process.exit(1);
  }
  const auth = { user: env.MAIL_USER, pass: env.MAIL_PASS };
  const imapPort = Number(env.MAIL_IMAP_PORT || 993);
  const smtpPort = Number(env.MAIL_SMTP_PORT || 465);
  return {
    from: env.MAIL_FROM || env.MAIL_USER,
    folder: env.MAIL_IMAP_FOLDER || 'INBOX',
    imap: { host: env.MAIL_IMAP_HOST, port: imapPort, secure: imapPort === 993, doSTARTTLS: imapPort === 993 ? undefined : true, auth, logger: false },
    // 465 = implizites TLS, 587 = STARTTLS (requireTLS: nie unverschlüsselt senden)
    smtp: { host: env.MAIL_SMTP_HOST, port: smtpPort, secure: smtpPort === 465, requireTLS: smtpPort !== 465, auth },
  };
}

async function imapClient(cfg) {
  const { ImapFlow } = await import('imapflow');
  const client = new ImapFlow(cfg.imap);
  await client.connect();
  return client;
}

async function cmdTest(cfg) {
  const client = await imapClient(cfg);
  const status = await client.status(cfg.folder, { messages: true });
  await client.logout();
  console.log(`IMAP ok: ${cfg.folder} hat ${status.messages} Nachrichten`);
  const nodemailer = (await import('nodemailer')).default;
  await nodemailer.createTransport(cfg.smtp).verify();
  console.log(`SMTP ok: ${cfg.smtp.host}:${cfg.smtp.port}`);
}

async function cmdFetch(cfg, root, days) {
  const { simpleParser } = await import('mailparser');
  const client = await imapClient(cfg);
  const incoming = [];
  try {
    await client.mailboxOpen(cfg.folder, { readOnly: true }); // nichts wird als gelesen markiert
    const since = new Date(Date.now() - days * 86400000);
    for await (const msg of client.fetch({ since }, { source: true })) {
      incoming.push(toCandidate(await simpleParser(msg.source)));
    }
  } finally {
    await client.logout();
  }
  const file = process.env.CAREER_OPS_REPLY_CANDIDATES || join(root, 'data', 'reply-candidates.json');
  const existing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const { all, added } = mergeCandidates(existing, incoming);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(all, null, 2), PRIVATE);
  console.log(`${incoming.length} Mails der letzten ${days} Tage gelesen, ${added} neu → ${file}`);
  console.log('Weiter: node reply-watch.mjs   (ordnet Antworten Bewerbungen zu, fragt vor jeder Statusänderung)');
}

function ask(q) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(q, (a) => { rl.close(); res(a.trim().toLowerCase()); }));
}

async function cmdSend(cfg, root, argv) {
  const to = flagValue(argv, '--to');
  const subject = flagValue(argv, '--subject');
  const bodyFile = flagValue(argv, '--body-file');
  const tracker = flagValue(argv, '--tracker');
  const attach = argv.flatMap((a, i) => (a === '--attach' ? [argv[i + 1]] : a.startsWith('--attach=') ? [a.slice(9)] : []));
  if (!to || !subject || !bodyFile) { console.error('send braucht --to, --subject und --body-file'); process.exit(1); }
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) { console.error(`Ungültige Empfängeradresse: ${to}`); process.exit(1); }
  if (tracker !== undefined && !/^\d+$/.test(tracker)) { console.error('--tracker erwartet eine Tracker-Nr.'); process.exit(1); }
  for (const f of [bodyFile, ...attach]) if (!f || !existsSync(f)) { console.error(`Datei nicht gefunden: ${f}`); process.exit(1); }
  const text = readFileSync(bodyFile, 'utf8');

  console.log('\n──────── Vorschau ────────');
  console.log(`Von:      ${cfg.from}\nAn:       ${to}\nBetreff:  ${subject}`);
  console.log(`Anhänge:  ${attach.length ? attach.map((a) => basename(a)).join(', ') : '—'}`);
  if (tracker) console.log(`Tracker:  Zeile ${tracker} wird auf "Applied" gesetzt`);
  console.log(`──────────────────────────\n${text}\n──────────────────────────`);
  if (!process.stdin.isTTY) { console.error('Kein Terminal: Versand nur nach Bestätigung im Terminal. Nichts gesendet.'); process.exit(2); }
  if (await ask('Wirklich senden? Tippe "ja": ') !== 'ja') { console.log('Abgebrochen, nichts gesendet.'); return; }

  const nodemailer = (await import('nodemailer')).default;
  const MailComposer = (await import('nodemailer/lib/mail-composer/index.js')).default;
  const mail = { from: cfg.from, to, subject, text, attachments: attach.map((p) => ({ path: resolve(p), filename: basename(p) })) };
  const raw = await new MailComposer(mail).compile().build();
  const info = await nodemailer.createTransport(cfg.smtp).sendMail({ envelope: { from: cfg.from, to: [to] }, raw });
  const messageId = info.messageId || '';
  console.log(`Gesendet an ${to} (${info.response || 'ok'})`);

  // Kopie in "Gesendet": viele Anbieter legen SMTP-Mails dort nicht selbst ab. Fehler hier verlieren keine Mail.
  try {
    const client = await imapClient(cfg);
    try {
      const sent = (await client.list()).find((b) => b.specialUse === '\\Sent');
      if (sent) { await client.append(sent.path, raw, ['\\Seen']); console.log(`Kopie abgelegt in "${sent.path}"`); }
      else console.log('Hinweis: kein "Gesendet"-Ordner gefunden, keine IMAP-Kopie abgelegt.');
    } finally { await client.logout(); }
  } catch (e) { console.log(`Hinweis: Kopie in "Gesendet" fehlgeschlagen (${e.message}). Die Mail ist trotzdem raus.`); }

  const today = localDay();
  const rec = recordSent(root, { to, subject, attachments: attach, messageId, tracker: tracker ?? '', day: today });
  if (rec.ok) console.log(`Protokolliert in ${rec.log}`);
  else { console.error(rec.message); process.exitCode = 3; }

  if (tracker) {
    const script = coreScript('set-status.mjs');
    try {
      execFileSync(process.execPath, [script, '--row', tracker, 'Applied', `--note=applied ${today} per E-Mail an ${to}`, '--on', today], { stdio: 'inherit' });
    } catch (e) {
      console.error(`Tracker nicht aktualisiert (${e.message}). Mail ist gesendet. Von Hand: node set-status.mjs --row ${tracker} Applied --note "applied ${today} per E-Mail"`);
      process.exitCode = process.exitCode || 4;
    }
  }
}

const USAGE = `Usage:
  node addon/mail.mjs test
  node addon/mail.mjs fetch [--days 14]
  node addon/mail.mjs send --to ADDR --subject TEXT --body-file FILE [--attach FILE]... [--tracker N]`;

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  validateFlags(argv, ['--days', '--to', '--subject', '--body-file', '--attach', '--tracker', '--help', '-h'], USAGE,
    { valueFlags: ['--days', '--to', '--subject', '--body-file', '--attach', '--tracker'], requireOperand: true });
  const cmd = argv[0];
  if (!['test', 'fetch', 'send'].includes(cmd)) { console.error(USAGE); process.exit(1); }
  const root = getCareerOpsRoot();
  // Nur die .env der Datenwurzel - eine zufaellige .env im Arbeitsverzeichnis wird nicht gelesen
  const { config: loadEnv } = await import('dotenv');
  loadEnv({ path: join(root, '.env'), quiet: true });
  const cfg = config();
  try {
    if (cmd === 'test') await cmdTest(cfg);
    if (cmd === 'fetch') {
      const days = Number(flagValue(argv, '--days') ?? 14);
      if (!Number.isInteger(days) || days < 1 || days > 365) { console.error('--days erwartet 1–365'); process.exit(1); }
      await cmdFetch(cfg, root, days);
    }
    if (cmd === 'send') await cmdSend(cfg, root, argv);
  } catch (e) {
    // Nie das Passwort ausgeben: nur die Fehlermeldung, keine Konfiguration.
    console.error(`Fehler: ${e.responseText || e.message}`);
    process.exit(1);
  }
}
