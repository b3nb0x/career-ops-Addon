import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { handler, sameOrigin } from '../web/server.mjs';

test('sameOrigin accepts only the own host', () => {
  assert.ok(sameOrigin({ host: '192.168.1.10:8443', origin: 'https://192.168.1.10:8443' }));
  assert.ok(!sameOrigin({ host: '192.168.1.10:8443', origin: 'https://evil.example' }));
  assert.ok(!sameOrigin({ host: '192.168.1.10:8443' }));
});

test('page, xlsx download, bad date and CSRF refusal', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'addon-web-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'data'));
  writeFileSync(join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-06 | A | B | N/A | Applied | ❌ | — | selbst beworben |\n');
  const srv = createServer(handler(root)).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.match(await (await fetch(`${base}/`)).text(), /Nachweis der Eigenbemühungen/);
    const x = await fetch(`${base}/nachweis.xlsx?from=2026-01-01`);
    assert.equal(x.status, 200);
    assert.equal(Buffer.from(await x.arrayBuffer()).readUInt32LE(0), 0x04034b50);
    assert.equal((await fetch(`${base}/nachweis.xlsx?from=gestern`)).status, 400);
    const p = await fetch(`${base}/portal-done`, { method: 'POST', body: 'name=XING', headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(p.status, 403);
    const ok = await fetch(`${base}/portal-done`, { method: 'POST', redirect: 'manual', body: 'name=XING', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(ok.status, 303);
    assert.match(decodeURIComponent(ok.headers.get('location')), /XING: aktualisiert am \d{4}-\d{2}-\d{2}/);
  } finally { srv.close(); }
});
