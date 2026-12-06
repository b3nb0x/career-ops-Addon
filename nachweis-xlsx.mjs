#!/usr/bin/env node
// nachweis-xlsx.mjs — Bewerbungsnachweis (Eigenbemühungen) als .xlsx für
// Nachweis der Eigenbemühungen für Behörden (z. B. Agentur für Arbeit, Jobcenter).
//
//   node addon/nachweis-xlsx.mjs [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--all] [--out file.xlsx]
//
// Liest den Tracker (data/applications.md) read-only. Standard: nur Zeilen, die
// tatsächlich beworben wurden (Status ab Applied oder ein erfasstes
// Bewerbungsdatum). --all nimmt auch Evaluated/SKIP mit.
// Kein externes Paket: das xlsx ist ein unkomprimiertes ZIP aus OOXML-Dateien.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { crc32 } from 'node:zlib';
import { getCareerOpsRoot, getProfilePath, resolveTrackerPath, resolveColumns, parseTrackerRow,
  statusLogAppliedDates, resolveAppliedDate, isMainModule, loadYaml, validateFlags, flagValue, localDay } from './lib/core.mjs';

const APPLIED_STATES = new Set(['applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected']);
const STATUS_DE = {
  evaluated: 'Geprüft, nicht beworben', speculative: 'Initiativbewerbung', applied: 'Beworben',
  responded: 'Antwort erhalten', assessment: 'Einstellungstest', interview: 'Vorstellungsgespräch',
  offer: 'Angebot erhalten', hired: 'Eingestellt', rejected: 'Absage', discarded: 'Zurückgezogen / Stelle entfallen',
  skip: 'Nicht passend',
};
const HEADERS = ['Lfd. Nr.', 'Bewerbungsdatum', 'Datumsquelle', 'Arbeitgeber', 'Stelle', 'Ort', 'Bewerbungsart',
  'Quelle / Vermittlungsvorschlag', 'Status', 'Gespräch am', 'Absage am', 'Bemerkungen', 'Stellen-URL', 'Tracker-Nr.'];
const WIDTHS = [8, 15, 22, 28, 34, 18, 24, 26, 24, 13, 13, 50, 40, 10];
// Notizen aus der importierten Bewerbungsliste (bewerbungen.csv) bzw. im selben Stil von Hand erfasst
const LISTED = /imported from bewerbungen|selbst beworben|angesprochen|über (Vermittler|Personaldienstleister)/i;

const stripMd = (s = '') => String(s).replace(/\*\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();

/** Tracker-Text → Nachweis-Zeilen (sortiert nach Datum). Pure, für Tests. */
export function buildRows(trackerText, statusLogText, { from, to, all = false } = {}) {
  const lines = trackerText.split(/\r?\n/);
  const colmap = resolveColumns(lines);
  const ledger = statusLogAppliedDates(statusLogText ?? '');
  const out = [];
  for (const line of lines) {
    const r = parseTrackerRow(line, colmap);
    if (!r) continue;
    const status = stripMd(r.status).toLowerCase();
    const { appliedDate, appDateSource } = resolveAppliedDate(r, ledger.get(r.num) ?? null);
    const notes = stripMd(r.notes);
    const hasApplied = appDateSource !== 'evaluation-date-fallback';
    // Zeilen aus der eigenen Bewerbungsliste: dort IST die Datumsspalte das Bewerbungsdatum.
    const listed = !hasApplied && LISTED.test(notes);
    if (!all && !hasApplied && !listed && !APPLIED_STATES.has(status)) continue;
    const date = appliedDate || r.date || '';
    // Mit Zeitraumfilter gehoeren Zeilen ohne Datum nicht in den Nachweis (sie fielen sonst
    // durch jeden Filter und verfaelschten den Zeitraum).
    if ((from || to) && !date) continue;
    if (from && date < from) continue;
    if (to && date > to) continue;
    out.push({
      date,
      source: hasApplied ? 'erfasst' : listed ? 'Bewerbungsliste' : 'Bewertungsdatum (Bewerbungsdatum nicht erfasst)',
      company: stripMd(r.company), role: stripMd(r.role), location: stripMd(r.location ?? ''),
      kind: /Vermittler|Personaldienstleister|Headhunter/i.test(notes) ? 'über Vermittler'
        : /angesprochen|AG\/HR/i.test(notes) ? 'vom Arbeitgeber angesprochen' : 'Eigeninitiative',
      via: stripMd(r.via ?? ''), status: STATUS_DE[status] ?? stripMd(r.status),
      interview: (notes.match(/Gespräch (\d{4}-\d{2}-\d{2})/) || [])[1] || '',
      rejected: (notes.match(/Absage (\d{4}-\d{2}-\d{2})/) || [])[1] || '',
      notes, url: r.url || '', num: r.num,
    });
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.num - b.num);
  return out;
}

const esc = (s) => String(s)
  // XML 1.0 verbietet Steuerzeichen; Excel verweigert sonst die Datei.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i) => String.fromCharCode(65 + i); // shortcut: max. 26 Spalten, reicht für 11
const cell = (ref, v, style = 0) => (typeof v === 'number'
  ? `<c r="${ref}" s="${style}"><v>${v}</v></c>`
  : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(v ?? '')}</t></is></c>`);

const HEAD_ROW = 7; // 5 Kopfzeilen + Leerzeile

function sheetXml(meta, rows) {
  const xmlRows = [];
  let r = 1;
  const add = (cells) => { xmlRows.push(`<row r="${r}">${cells.map((c, i) => cell(`${colName(i)}${r}`, c.v, c.s)).join('')}</row>`); r++; };
  add([{ v: 'Nachweis der Eigenbemühungen / Bewerbungsaktivitäten', s: 1 }]);
  add([{ v: 'Name:' }, { v: meta.name }]);
  add([{ v: 'Zeitraum:' }, { v: meta.range }]);
  add([{ v: 'Erstellt am:' }, { v: meta.created }]);
  add([{ v: 'Anzahl Bewerbungen:' }, { v: rows.length }]);
  r++;
  add(HEADERS.map((v) => ({ v, s: 1 })));
  rows.forEach((x, i) => add([i + 1, x.date, x.source, x.company, x.role, x.location, x.kind, x.via, x.status, x.interview, x.rejected, x.notes, x.url, x.num]
    .map((v) => ({ v, s: 2 }))));
  const last = colName(HEADERS.length - 1);
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${HEAD_ROW}" topLeftCell="A${HEAD_ROW + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${WIDTHS.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + (rows.length ? `<autoFilter ref="A${HEAD_ROW}:${last}${HEAD_ROW + rows.length}"/>` : '')
    + '<pageSetup orientation="landscape"/>'
    + '</worksheet>';
}

const FILES = (sheet) => ({
  '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Nachweis" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  // Stil 0 = normal, 1 = fett, 2 = umbrechend + oben ausgerichtet
  'xl/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf fontId="0"/><xf fontId="1" applyFont="1"/><xf fontId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': sheet,
});

/** Minimaler ZIP-Writer (STORE, ohne Kompression). */
export function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0x21, 12); // DOS-Datum 1980-01-01
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, data);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  const n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export function buildXlsx(meta, rows) {
  return zip(FILES(sheetXml(meta, rows)));
}

/** Tracker der Datenwurzel → { buffer (xlsx), rows, today }. Auch von der Addon-Weboberfläche genutzt. */
export function exportNachweis(root, { from, to, all = false } = {}) {
  const tracker = resolveTrackerPath(root);
  if (!existsSync(tracker)) throw new Error(`Kein Tracker gefunden: ${tracker}`);
  const statusLog = join(dirname(tracker), 'status-log.tsv');
  let name = '';
  try { name = loadYaml(readFileSync(getProfilePath(root), 'utf8'))?.candidate?.full_name ?? ''; } catch { /* Name bleibt leer */ }
  const rows = buildRows(readFileSync(tracker, 'utf8'), existsSync(statusLog) ? readFileSync(statusLog, 'utf8') : '', { from, to, all });
  const today = localDay();
  const de = (d) => (d ? d.split('-').reverse().join('.') : '');
  const meta = { name, created: de(today), range: from || to ? `${de(from) || 'Beginn'} – ${de(to) || de(today)}` : 'gesamt' };
  return { buffer: buildXlsx(meta, rows), rows, today };
}

const USAGE = 'Usage: node addon/nachweis-xlsx.mjs [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--all] [--out file.xlsx]';

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  validateFlags(argv, ['--from', '--to', '--all', '--out', '--help', '-h'], USAGE, { valueFlags: ['--from', '--to', '--out'], requireOperand: true });
  const from = flagValue(argv, '--from');
  const to = flagValue(argv, '--to');
  for (const [k, v] of [['--from', from], ['--to', to]]) {
    if (v !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v)) { console.error(`${k} erwartet YYYY-MM-DD, nicht "${v}"`); process.exit(1); }
  }
  const root = getCareerOpsRoot();
  let res;
  try { res = exportNachweis(root, { from, to, all: argv.includes('--all') }); } catch (e) { console.error(e.message); process.exit(1); }
  const { buffer, rows, today } = res;
  const out = flagValue(argv, '--out') || join(root, 'output', `nachweis-eigenbemuehungen-${today}.xlsx`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buffer);
  const undated = rows.filter((x) => x.source.startsWith('Bewertungsdatum')).length;
  console.log(`${rows.length} Bewerbungen → ${out}`);
  if (undated) console.log(`Hinweis: ${undated} Zeile(n) ohne erfasstes Bewerbungsdatum (Spalte "Datumsquelle"). Nachtragen mit: node set-status.mjs <tracker-nr> Applied --note "applied YYYY-MM-DD"`);
}
