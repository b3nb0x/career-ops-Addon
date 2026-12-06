// Einzige Andockstelle an den career-ops-Grundcode. Ändert ein Update eine dieser Schnittstellen,
// schlagen die Addon-Tests an (addon/update.sh rollt das Update dann zurück) und nur hier ist nachzubessern.
export { getCareerOpsRoot, getProfilePath, resolveTrackerPath } from '../../path-resolver.mjs';
export { resolveColumns, parseTrackerRow } from '../../tracker-parse.mjs';
export { statusLogAppliedDates, resolveAppliedDate } from '../../followup-cadence.mjs';
export { isMainModule } from '../../lib/is-main-module.mjs';
export { loadYaml } from '../../lib/yaml-document.mjs';
export { validateFlags, flagValue } from '../../lib/cli-flags.mjs';
import { fileURLToPath } from 'node:url';
/** Heutiges Datum (oder d) in lokaler Zeit als YYYY-MM-DD. toISOString() waere UTC
 *  und ergaebe zwischen 0 und 1/2 Uhr deutscher Zeit den Vortag. */
export const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Pfad eines Grundcode-Skripts, z. B. coreScript('set-status.mjs'). */
export const coreScript = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
