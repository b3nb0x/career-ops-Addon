#!/bin/sh
# Täglicher Lauf (Timer career-agent-daily, 07:30):
#   1. career-ops-Update prüfen und automatisch einspielen (nur veröffentlichte Releases)
#   2. Addon-Tests + doctor; schlägt etwas fehl → Update zurückrollen (Grundcode bleibt lauffähig)
#   3. Stellensuche (scan.mjs) und Bewerbungslisten (data/export-bewerbungen.mjs)
# Protokoll: data/scan.log. Keine KI, nichts wird versendet.
set -u
cd "$(dirname "$0")/.." || exit 1
NODE="${NODE:-$(command -v node)}"
log() { echo "$(date -Is) [daily] $*"; }

addon_ok() { "$NODE" --test addon/tests/*.test.mjs >/dev/null 2>&1 && "$NODE" doctor.mjs --json >/dev/null 2>&1; }

log "== Start"
st=$("$NODE" update-system.mjs check 2>&1)
case "$st" in
  *'"update-available"'*)
    log "Update verfügbar: $st"
    if "$NODE" update-system.mjs apply --confirm; then
      if addon_ok; then
        log "Update eingespielt, Addon-Tests ok: $("$NODE" update-system.mjs status)"
        systemctl --user restart career-agent-web.service career-agent-addon.service 2>&1 || log "Neustart der Web-Dienste fehlgeschlagen"
        rm -f data/UPDATE-PROBLEM.txt
      else
        log "FEHLER: Addon passt nicht zum neuen Grundcode → Rollback"
        "$NODE" update-system.mjs rollback
        { echo "$(date -Is): Update ($st) wurde zurückgerollt, weil die Addon-Tests danach fehlschlugen."
          echo "Prüfen: cd addon && npm test   (Anpassung meist nur in addon/lib/core.mjs nötig)"; } > data/UPDATE-PROBLEM.txt
      fi
    else
      log "FEHLER: update-system apply ist fehlgeschlagen (der Updater stellt den alten Stand selbst wieder her)"
    fi ;;
  *) log "Update: $st" ;;
esac

"$NODE" scan.mjs || log "scan.mjs endete mit Fehler"
"$NODE" data/export-bewerbungen.mjs || log "export-bewerbungen.mjs endete mit Fehler"
log "== Ende"
