#!/usr/bin/env node
// portal-profiles.mjs — Erinnerung, wann Profile auf Karriereportalen zu aktualisieren sind.
// Legt KEINE Profile an und loggt sich nirgends ein (Nutzungsbedingungen der Portale): die Texte
// erzeugt der Agent nach modes/_custom.md → "Portal-Profiltexte", eingefügt wird von Hand.
//
//   node addon/portal-profiles.mjs [status]          Übersicht, fällige Portale zuerst
//   node addon/portal-profiles.mjs done <Portal> [--on YYYY-MM-DD]   als aktualisiert markieren
//
// Daten: data/portal-profiles.yml (User Layer), wird beim ersten Aufruf angelegt.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import * as yaml from 'js-yaml';
import { getCareerOpsRoot, isMainModule, loadYaml, validateFlags, flagValue } from './lib/core.mjs';

export const DEFAULT_PORTALS = [
  { name: 'BA-Jobbörse', url: 'https://www.arbeitsagentur.de/jobsuche/', interval_days: 14, last_updated: null },
  { name: 'StepStone', url: 'https://www.stepstone.de', interval_days: 14, last_updated: null },
  { name: 'Indeed', url: 'https://de.indeed.com', interval_days: 14, last_updated: null },
  { name: 'LinkedIn', url: 'https://www.linkedin.com', interval_days: 30, last_updated: null },
  { name: 'XING', url: 'https://www.xing.com', interval_days: 30, last_updated: null },
];

export const slug = (name) => name.toLowerCase().replace(/ö/g, 'oe').replace(/ä/g, 'ae').replace(/ü/g, 'ue').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const dayMs = 86400000;
/** Portale mit Fälligkeit; nie aktualisiert = sofort fällig. Pure, für Tests. */
export function withDue(portals, today) {
  const t = Date.parse(`${today}T00:00:00Z`);
  return portals.map((p) => {
    const last = p.last_updated ? Date.parse(`${p.last_updated}T00:00:00Z`) : NaN;
    const daysLeft = Number.isNaN(last) ? -Infinity : Math.round((last + (p.interval_days ?? 14) * dayMs - t) / dayMs);
    return { ...p, daysLeft, due: daysLeft <= 0 };
  }).sort((a, b) => a.daysLeft - b.daysLeft);
}

const USAGE = 'Usage: node addon/portal-profiles.mjs [status] | done <Portal> [--on YYYY-MM-DD]';

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  validateFlags(argv, ['--on', '--help', '-h'], USAGE, { valueFlags: ['--on'], requireOperand: true });
  const root = getCareerOpsRoot();
  const file = join(root, 'data', 'portal-profiles.yml');
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, yaml.dump({ portals: DEFAULT_PORTALS }));
    console.log(`Angelegt: ${file} (Portale/Intervalle dort anpassen)`);
  }
  const data = loadYaml(readFileSync(file, 'utf8')) ?? {};
  const portals = Array.isArray(data.portals) ? data.portals : [];
  const today = new Date().toISOString().slice(0, 10);
  const positional = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--on');
  const cmd = positional[0] ?? 'status';

  if (cmd === 'done') {
    const name = positional.slice(1).join(' ');
    const on = flagValue(argv, '--on') ?? today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) { console.error('--on erwartet YYYY-MM-DD'); process.exit(1); }
    const p = portals.find((x) => slug(String(x.name)) === slug(name));
    if (!p) { console.error(`Unbekanntes Portal "${name}". Bekannt: ${portals.map((x) => x.name).join(', ')}`); process.exit(1); }
    p.last_updated = on;
    writeFileSync(file, yaml.dump({ ...data, portals }));
    console.log(`${p.name}: aktualisiert am ${on}`);
  } else if (cmd === 'status') {
    for (const p of withDue(portals, today)) {
      const text = existsSync(join(root, 'output', 'portal-profiles', `${slug(p.name)}.md`)) ? 'Text vorhanden' : 'kein Text';
      const when = p.daysLeft === -Infinity ? 'nie aktualisiert' : p.due ? `seit ${-p.daysLeft} Tag(en) fällig` : `fällig in ${p.daysLeft} Tag(en)`;
      console.log(`${p.due ? '⚠' : '✓'} ${p.name.padEnd(12)} ${when.padEnd(24)} ${text.padEnd(15)} ${p.url ?? ''}`);
    }
    console.log('\nTexte erzeugen: in Claude Code "Portal-Profiltexte erstellen" sagen → output/portal-profiles/<portal>.md');
    console.log('Nach dem Einfügen im Portal: node addon/portal-profiles.mjs done <Portal>');
  } else {
    console.error(USAGE);
    process.exit(1);
  }
}
