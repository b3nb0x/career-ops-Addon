#!/bin/sh
# Täglicher Lauf (Timer career-agent-daily, 07:30):
#   1. career-ops-Update prüfen und automatisch einspielen (nur veröffentlichte Releases)
#   2. Addon-Tests + doctor; schlägt etwas fehl → Update zurückrollen (Grundcode bleibt lauffähig)
#   3. Stellensuche (scan.mjs) und Bewerbungslisten (data/export-bewerbungen.mjs)
# Protokoll: data/scan.log. Keine KI, nichts wird versendet.
# Exit-Code != 0, wenn etwas schiefging (systemd zeigt den Lauf dann als fehlgeschlagen).
set -u
umask 077                       # Logs und Listen enthalten personenbezogene Daten
cd "$(dirname "$0")/.." || exit 1
NODE="${NODE:-$(command -v node)}"
log() { echo "$(date -Is) [daily] $*"; }
rc=0
fail() { log "FEHLER: $*"; rc=1; }

# update-system.mjs apply: Exit 3 = Update eingespielt, nur `npm install` fehlgeschlagen.
# Dann rollt der Updater NICHT selbst zurück - die Addon-Tests entscheiden.
UPDATE_APPLIED_INSTALL_FAILED=3
# Zuletzt zurückgerollte Version: nicht jeden Tag erneut einspielen
REJECTED=data/UPDATE-REJECTED

# Addon-Tests + doctor; Ausgabe (gekürzt) ins Log, damit ein Rollback eine Diagnose hat
addon_ok() {
  out=$("$NODE" --test addon/tests/*.test.mjs 2>&1); t=$?
  printf '%s\n' "$out" | tail -n 40
  [ "$t" -eq 0 ] || return 1
  out=$("$NODE" doctor.mjs --json 2>&1); t=$?
  printf '%s\n' "$out" | tail -n 40
  [ "$t" -eq 0 ]
}

rollback() {
  log "Rollback auf den vorherigen Stand ..."
  printf '%s\n' "$remote" > "$REJECTED"
  if "$NODE" update-system.mjs rollback && addon_ok; then
    { echo "$(date -Is): Update ($st) wurde zurückgerollt, weil die Addon-Tests danach fehlschlugen."
      echo "Version ${remote} wird nicht erneut automatisch eingespielt (data/UPDATE-REJECTED löschen, um es zu erzwingen)."
      echo "Prüfen: cd addon && npm test   (Anpassung meist nur in addon/lib/core.mjs nötig)"; } > data/UPDATE-PROBLEM.txt
    log "Rollback ok, Addon-Tests ok."
  else
    { echo "$(date -Is): Update ($st): Addon-Tests schlugen fehl UND der Rollback ist fehlgeschlagen."
      echo "Der Grundcode ist evtl. nicht lauffähig. Von Hand: node update-system.mjs rollback; cd addon && npm test"; } > data/UPDATE-PROBLEM.txt
    log "Rollback ist fehlgeschlagen - siehe data/UPDATE-PROBLEM.txt"
  fi
  rc=1
}

log "== Start"
st=$("$NODE" update-system.mjs check 2>&1)
remote=$(printf '%s' "$st" | sed -n 's/.*"remote":"\([^"]*\)".*/\1/p')
case "$st" in
  *'"update-available"'*)
    if [ -n "$remote" ] && [ -f "$REJECTED" ] && [ "$(cat "$REJECTED")" = "$remote" ]; then
      log "Update ${remote} verfügbar, wurde aber schon einmal zurückgerollt - übersprungen."
    else
      log "Update verfügbar: $st"
      "$NODE" update-system.mjs apply --confirm; ar=$?
      if [ "$ar" -eq 0 ] || [ "$ar" -eq "$UPDATE_APPLIED_INSTALL_FAILED" ]; then
        [ "$ar" -eq 0 ] || log "Update eingespielt, aber npm install ist fehlgeschlagen - Addon-Tests entscheiden"
        if addon_ok; then
          log "Update eingespielt, Addon-Tests ok: $("$NODE" update-system.mjs status)"
          systemctl --user restart career-agent-web.service career-agent-addon.service 2>&1 || fail "Neustart der Web-Dienste fehlgeschlagen"
          rm -f data/UPDATE-PROBLEM.txt "$REJECTED"
        else
          log "FEHLER: Addon passt nicht zum neuen Grundcode"
          rollback
        fi
      else
        fail "update-system apply ist fehlgeschlagen (Exit $ar; der Updater stellt den alten Stand selbst wieder her)"
      fi
    fi ;;
  *) log "Update: $st" ;;
esac

"$NODE" scan.mjs || fail "scan.mjs endete mit Fehler"
"$NODE" data/export-bewerbungen.mjs || fail "export-bewerbungen.mjs endete mit Fehler"
log "== Ende (Exit $rc)"
exit "$rc"
