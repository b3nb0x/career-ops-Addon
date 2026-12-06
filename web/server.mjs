#!/usr/bin/env node
// Addon-Weboberfläche: läuft neben der career-ops-GUI, ohne deren Code zu ändern.
// nginx leitet https://<host>:8443/addon/ hierher (Pfad ohne /addon). Nur 127.0.0.1, Anmeldung macht nginx.
//
//   node addon/web/server.mjs        (Port: ADDON_PORT, Standard 3101)

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getCareerOpsRoot, loadYaml, localDay } from '../lib/core.mjs';
import { exportNachweis } from '../nachweis-xlsx.mjs';
import { DEFAULT_PORTALS, withDue, slug } from '../portal-profiles.mjs';

const PORT = Number(process.env.ADDON_PORT || 3101);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PORTAL_CLI = fileURLToPath(new URL('../portal-profiles.mjs', import.meta.url));

const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Host-Header pruefen (DNS-Rebinding): eine fremde Seite kann 127.0.0.1:3101 nur unter
 *  einem eigenen Domainnamen erreichen. Erlaubt sind daher IP-Literale (direkt oder ueber
 *  nginx mit Host $http_host), localhost und Namen aus ADDON_ALLOWED_HOSTS. Pure, fuer Tests. */
export function allowedHost(host, extra = process.env.ADDON_ALLOWED_HOSTS ?? '') {
  if (!host || typeof host !== 'string') return false;
  let name;
  try { name = new URL(`http://${host}`).hostname.toLowerCase(); } catch { return false; }
  if (name === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true;          // IPv4-Literal
  if (/^\[[0-9a-f:.]+\]$/.test(name)) return true;                 // IPv6-Literal
  return extra.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes(name);
}

/** Nur http(s)-Links ausgeben (kein javascript:/data: aus der YAML). */
const safeUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol) ? u : ''; } catch { return ''; } };

/** POST nur vom eigenen Origin (CSRF-Schutz hinter dem Basic-Auth-Proxy). Pure, für Tests. */
export function sameOrigin(headers) {
  const host = headers['x-forwarded-host'] || headers.host;
  const src = headers.origin || headers.referer;
  if (!host || !src) return false;
  try { return new URL(src).host === host; } catch { return false; }
}

function page(root, msg = '') {
  const file = join(root, 'data', 'portal-profiles.yml');
  const portals = existsSync(file) ? (loadYaml(readFileSync(file, 'utf8'))?.portals ?? []) : DEFAULT_PORTALS;
  const today = localDay();
  const portalRows = withDue(portals, today).map((p) => {
    const when = p.daysLeft === -Infinity ? 'nie aktualisiert' : p.due ? `seit ${-p.daysLeft} Tag(en) fällig` : `fällig in ${p.daysLeft} Tag(en)`;
    const text = existsSync(join(root, 'output', 'portal-profiles', `${slug(p.name)}.md`)) ? 'vorhanden' : '—';
    const link = safeUrl(p.url);
    const name = link ? `<a href="${h(link)}" target="_blank" rel="noopener noreferrer">${h(p.name)}</a>` : h(p.name);
    return `<tr class="${p.due ? 'due' : ''}"><td>${p.due ? '⚠' : '✓'} ${name}</td>
      <td>${h(when)}</td><td>${h(p.last_updated ?? '—')}</td><td>${text}</td>
      <td><form method="post" action="portal-done"><input type="hidden" name="name" value="${h(p.name)}"><button>heute aktualisiert</button></form></td></tr>`;
  }).join('');
  const sentFile = join(root, 'data', 'mail-sent.tsv');
  const sent = existsSync(sentFile) ? readFileSync(sentFile, 'utf8').trim().split('\n').slice(1).reverse().slice(0, 20) : [];
  const sentRows = sent.map((l) => `<tr>${l.split('\t').slice(0, 4).map((c) => `<td>${h(c)}</td>`).join('')}</tr>`).join('')
    || '<tr><td colspan="4">noch keine Mail über das Addon gesendet</td></tr>';
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>career-agent Addon</title><style>
body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#1f2328;background:#fff}
h1{font-size:1.4rem}h2{font-size:1.1rem;margin-top:2rem;border-bottom:1px solid #d0d7de}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.35rem .5rem;border-bottom:1px solid #eaeef2}
tr.due td{background:#fff8e5}button{cursor:pointer;padding:.3rem .7rem}label{margin-right:1rem}
.msg{background:#dafbe1;padding:.5rem 1rem;border-radius:6px}code{background:#f6f8fa;padding:0 .3rem}
@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}tr.due td{background:#3b2e00}td,th{border-color:#30363d}code{background:#161b22}.msg{background:#033a16}a{color:#4493f8}}
</style></head><body>
<p><a href="/">← zurück zur career-ops-Oberfläche</a></p>
<h1>career-agent Addon</h1>${msg ? `<p class="msg" role="status">${h(msg)}</p>` : ''}
<h2>Nachweis der Eigenbemühungen (XLSX)</h2>
<p>Für Behörden, z. B. Agentur für Arbeit oder Jobcenter. Ohne Datum: alle Bewerbungen.</p>
<form method="get" action="nachweis.xlsx">
<label>von <input type="date" name="from"></label><label>bis <input type="date" name="to"></label>
<label><input type="checkbox" name="all" value="1"> auch nicht beworbene Stellen</label><button>Herunterladen</button></form>
<h2>Profile auf Karriereportalen</h2>
<p>Texte erzeugen: in Claude Code „Portal-Profiltexte erstellen“ sagen. Einfügen im Portal machst du selbst.</p>
<table><thead><tr><th>Portal</th><th>Fällig</th><th>Zuletzt</th><th>Text</th><th></th></tr></thead><tbody>${portalRows}</tbody></table>
<h2>Gesendete Bewerbungs-Mails</h2>
<table><thead><tr><th>Datum</th><th>An</th><th>Betreff</th><th>Anhänge</th></tr></thead><tbody>${sentRows}</tbody></table>
<p>Mails abrufen: <code>node addon/mail.mjs fetch</code> · senden nur im Terminal mit Bestätigung.</p>
</body></html>`;
}

async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 10_000) throw new Error('zu groß'); }
  return new URLSearchParams(s);
}

export function handler(root) {
  return async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, type, data, extra = {}) => {
      res.writeHead(code, {
        'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...extra,
      });
      res.end(data);
    };
    if (!allowedHost(req.headers.host)) return send(421, 'text/plain; charset=utf-8', 'Host nicht erlaubt');
    try {
      if (req.method === 'GET' && url.pathname === '/') return send(200, 'text/html; charset=utf-8', page(root, url.searchParams.get('msg') ?? ''));
      if (req.method === 'GET' && url.pathname === '/nachweis.xlsx') {
        const q = url.searchParams;
        const opt = { all: q.get('all') === '1' };
        for (const k of ['from', 'to']) {
          const v = q.get(k);
          if (!v) continue;
          if (!DAY.test(v)) return send(400, 'text/plain; charset=utf-8', `${k} erwartet YYYY-MM-DD`);
          opt[k] = v;
        }
        const { buffer, today } = exportNachweis(root, opt);
        return send(200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer,
          { 'Content-Disposition': `attachment; filename="nachweis-eigenbemuehungen-${today}.xlsx"` });
      }
      if (req.method === 'POST' && url.pathname === '/portal-done') {
        if (!sameOrigin(req.headers)) return send(403, 'text/plain; charset=utf-8', 'Anfrage von fremder Seite abgelehnt');
        const name = (await body(req)).get('name') ?? '';
        // asynchron mit Timeout (blockiert den Server nicht); Details nur ins Log, dem Client kurz
        const msg = await new Promise((resolve) => {
          execFile(process.execPath, [PORTAL_CLI, 'done', name], { env: { ...process.env, CAREER_OPS_ROOT: root }, encoding: 'utf8', timeout: 15_000 },
            (err, stdout, stderr) => {
              if (!err) return resolve(stdout.trim().slice(0, 300));
              console.error(`portal-done ${JSON.stringify(name)}: ${String(stderr || err.message).trim()}`);
              resolve('Fehler beim Aktualisieren (Details im Dienst-Log)');
            });
        });
        return send(303, 'text/plain', '', { Location: `./?msg=${encodeURIComponent(msg)}` });
      }
      return send(404, 'text/plain; charset=utf-8', 'nicht gefunden');
    } catch (e) {
      console.error(`Addon-GUI ${req.method} ${url.pathname}: ${e.stack || e.message}`);
      return send(500, 'text/plain; charset=utf-8', 'Interner Fehler (Details im Dienst-Log)');
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = getCareerOpsRoot();
  createServer(handler(root)).listen(PORT, '127.0.0.1', () => console.log(`Addon-GUI auf http://127.0.0.1:${PORT} (Daten: ${root})`));
}
