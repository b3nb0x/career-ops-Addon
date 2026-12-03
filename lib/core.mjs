// Einzige Andockstelle an den career-ops-Grundcode. Ändert ein Update eine dieser Schnittstellen,
// schlagen die Addon-Tests an (addon/update.sh rollt das Update dann zurück) und nur hier ist nachzubessern.
export { getCareerOpsRoot, getProfilePath, resolveTrackerPath } from '../../path-resolver.mjs';
export { resolveColumns, parseTrackerRow } from '../../tracker-parse.mjs';
export { statusLogAppliedDates, resolveAppliedDate } from '../../followup-cadence.mjs';
export { isMainModule } from '../../lib/is-main-module.mjs';
export { loadYaml } from '../../lib/yaml-document.mjs';
export { validateFlags, flagValue } from '../../lib/cli-flags.mjs';
import { fileURLToPath } from 'node:url';
/** Pfad eines Grundcode-Skripts, z. B. coreScript('set-status.mjs'). */
export const coreScript = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
