// Tests für die Befunde des Repo-Audits (Host-Prüfung, Header, Datum, Filter,
// Dateirechte, Versand-Nachlauf, daily.sh-Update/Rollback).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, existsSync, rmSync, copyFileSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handler, allowedHost } from '../web/server.mjs';
import { localDay } from '../lib/core.mjs';
import { buildRows } from '../nachweis-xlsx.mjs';
import { recordSent } from '../mail.mjs';

const ADDON = join(dirname(fileURLToPath(import.meta.url)), '..');

function tmp(t, prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

test('allowedHost: IP-Literale, localhost und Allowlist, keine fremden Namen (DNS-Rebinding)', () => {
  for (const h of ['127.0.0.1:3101', 'localhost:3101', '[::1]:3101', '10.0.0.119:8443', '192.168.1.10'])
    assert.ok(allowedHost(h, ''), h);
  for (const h of ['evil.example', 'evil.example:3101', '127.0.0.1.evil.example', '', undefined])
    assert.ok(!allowedHost(h, ''), String(h));
  assert.ok(allowedHost('box.lan:8443', 'box.lan, other.lan'));
});

async function serve(t, root) {
  const srv = createServer(handler(root)).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  t.after(() => srv.close());
  return srv.address().port;
}

function get(port, path, host) {
  return new Promise((resolve, reject) => {
    import('node:http').then(({ request }) => {
      const req = request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
        let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
      });
      req.on('error', reject); req.end();
    });
  });
}

test('Server: fremder Host 421, Schutz-Header, kein javascript:-Link, XLSX no-store', async (t) => {
  const root = tmp(t, 'addon-hard-');
  mkdirSync(join(root, 'data'));
  writeFileSync(join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-06 | A | B | N/A | Applied | ❌ | — | selbst beworben |\n');
  writeFileSync(join(root, 'data', 'portal-profiles.yml'), 'portals:\n  - name: Boese\n    url: "javascript:alert(1)"\n    interval_days: 30\n');
  const port = await serve(t, root);
  assert.equal((await get(port, '/', 'evil.example')).status, 421);
  assert.equal((await get(port, '/nachweis.xlsx', 'evil.example:3101')).status, 421);
  const ok = await get(port, '/', `127.0.0.1:${port}`);
  assert.equal(ok.status, 200);
  assert.match(ok.headers['content-security-policy'] ?? '', /frame-ancestors 'none'/);
  assert.equal(ok.headers['x-frame-options'], 'DENY');
  assert.doesNotMatch(ok.body, /href="javascript:/i);
  const x = await get(port, '/nachweis.xlsx', `127.0.0.1:${port}`);
  assert.equal(x.status, 200);
  assert.match(x.headers['cache-control'] ?? '', /no-store/);
});

test('localDay: lokales Datum statt UTC', () => {
  const old = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    assert.equal(localDay(new Date('2026-01-05T23:30:00Z')), '2026-01-06');
    assert.equal(localDay(new Date('2026-07-05T22:30:00Z')), '2026-07-06');
  } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
});

test('Nachweis: Zeilen ohne Datum fallen bei Zeitraumfilter heraus', () => {
  const tracker = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n'
    + '| 1 | 2026-01-06 | A | B | N/A | Applied | ❌ | — | selbst beworben |\n'
    + '| 2 |  | OhneDatum | C | N/A | Applied | ❌ | — | selbst beworben |\n';
  const all = buildRows(tracker, '', {});
  assert.ok(all.some((r) => r.company === 'OhneDatum'), 'ohne Filter bleibt die Zeile drin');
  const ranged = buildRows(tracker, '', { from: '2026-01-01', to: '2026-01-31' });
  assert.deepEqual(ranged.map((r) => r.company), ['A']);
});

test('recordSent: Protokoll 0600; Fehler nach dem Versand sagt "gesendet" und setzt Exit-Code', (t) => {
  const root = tmp(t, 'addon-sent-');
  const r = recordSent(root, { to: 'a@b.de', subject: 'S', attachments: [], messageId: '<x>', day: '2026-01-06' });
  assert.equal(r.ok, true);
  assert.equal(statSync(join(root, 'data', 'mail-sent.tsv')).mode & 0o777, 0o600);
  const ro = tmp(t, 'addon-sent-ro-');
  writeFileSync(join(ro, 'data'), 'keine Verzeichnis');   // mkdir data scheitert
  const err = recordSent(ro, { to: 'a@b.de', subject: 'S', attachments: [], messageId: '<x>', day: '2026-01-06' });
  assert.equal(err.ok, false);
  assert.match(err.message, /gesendet/i);
  assert.match(err.message, /nicht erneut senden/i);
});

test('package.json: alle importierten Pakete und Node-Version deklariert; .gitignore schützt Daten', () => {
  const pkg = JSON.parse(readFileSync(join(ADDON, 'package.json'), 'utf8'));
  for (const d of ['dotenv', 'js-yaml', 'imapflow', 'mailparser', 'nodemailer']) assert.ok(pkg.dependencies?.[d], d);
  assert.match(pkg.engines?.node ?? '', />=\s*2[02]/);
  const gi = readFileSync(join(ADDON, '.gitignore'), 'utf8');
  for (const p of ['.env', 'data/', 'output/', '*.xlsx', '*.log']) assert.ok(gi.includes(p), p);
  assert.doesNotMatch(readFileSync(join(ADDON, 'mail.mjs'), 'utf8'), /process\.cwd\(\), '\.env'/);
});

// --- daily.sh: Update, Rollback, Exit-Code ------------------------------------
function dailyEnv(t, scenario) {
  const root = tmp(t, 'addon-daily-');
  mkdirSync(join(root, 'addon'));
  mkdirSync(join(root, 'data'));
  mkdirSync(join(root, 'bin'));
  copyFileSync(join(ADDON, 'daily.sh'), join(root, 'addon', 'daily.sh'));
  const calls = join(root, 'calls.log');
  const stub = `#!/bin/sh
echo "$*" >> "${calls}"
case "$1" in
  update-system.mjs) case "$2" in
      check) echo '{"status":"update-available","local":"1.0.0","remote":"${scenario.remote ?? '1.1.0'}"}' ;;
      apply) exit ${scenario.apply ?? 0} ;;
      rollback) exit ${scenario.rollback ?? 0} ;;
      status) echo status-ok ;;
    esac ;;
  --test) exit ${scenario.tests ?? 0} ;;
  doctor.mjs) exit 0 ;;
esac
exit 0
`;
  writeFileSync(join(root, 'bin', 'node'), stub); chmodSync(join(root, 'bin', 'node'), 0o755);
  writeFileSync(join(root, 'bin', 'systemctl'), '#!/bin/sh\nexit 0\n'); chmodSync(join(root, 'bin', 'systemctl'), 0o755);
  const run = () => spawnSync('sh', [join(root, 'addon', 'daily.sh')], {
    env: { PATH: `${join(root, 'bin')}:/usr/bin:/bin`, NODE: join(root, 'bin', 'node') }, encoding: 'utf8' });
  return { root, calls, run };
}

test('daily.sh: Update eingespielt, npm install fehlgeschlagen (Exit 3) → Tests laufen, bei Fehler Rollback', (t) => {
  const e = dailyEnv(t, { apply: 3, tests: 1 });
  const r = e.run();
  assert.match(readFileSync(e.calls, 'utf8'), /update-system\.mjs rollback/);
  assert.notEqual(r.status, 0);
});

test('daily.sh: Exit 3 und Tests ok → kein Rollback, Exit 0', (t) => {
  const e = dailyEnv(t, { apply: 3, tests: 0 });
  const r = e.run();
  assert.doesNotMatch(readFileSync(e.calls, 'utf8'), /rollback/);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('daily.sh: gescheiterter Rollback wird gemeldet und endet mit Fehler', (t) => {
  const e = dailyEnv(t, { apply: 0, tests: 1, rollback: 1 });
  const r = e.run();
  assert.notEqual(r.status, 0);
  assert.match(readFileSync(join(e.root, 'data', 'UPDATE-PROBLEM.txt'), 'utf8'), /Rollback (ist )?fehlgeschlagen/i);
});

test('daily.sh: abgelehnte Version wird nicht täglich erneut eingespielt', (t) => {
  const e = dailyEnv(t, { apply: 0, tests: 1, remote: '1.1.0' });
  e.run();
  writeFileSync(e.calls, '');
  e.run();
  assert.doesNotMatch(readFileSync(e.calls, 'utf8'), /update-system\.mjs apply/);
});
