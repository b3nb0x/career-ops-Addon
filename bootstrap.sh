#!/bin/sh
# Einrichtung in einem Schritt:  curl -fsSL <raw-url>/bootstrap.sh | sh
# Holt career-ops (letztes veröffentlichtes Release, unverändert) und dieses Addon, dann addon/install.sh.
# Variablen: TARGET (Zielordner, Standard ~/career-agent), CAREER_OPS_REPO, ADDON_REPO, ADDON_NO_SERVICES=1,
#            ADDON_REF (Tag oder Commit des Addons; Standard: Stand von main - fuer reproduzierbare Installs setzen)
# Alles steckt in main(), das erst in der letzten Zeile läuft: ein abgebrochener Download führt nichts halb aus.
main() {
  set -eu
  TARGET="${TARGET:-$HOME/career-agent}"
  CAREER_OPS_REPO="${CAREER_OPS_REPO:-https://github.com/career-ops-hq/career-ops.git}"
  ADDON_REPO="${ADDON_REPO:-https://github.com/b3nb0x/career-ops-Addon.git}"
  for c in git node npm; do command -v "$c" >/dev/null || { echo "Fehlt: $c (bitte zuerst installieren)"; exit 1; }; done
  # Nie über bestehende Daten installieren
  [ ! -e "$TARGET" ] || { echo "$TARGET existiert schon, nichts geändert. Anderen Ordner wählen: TARGET=/pfad sh bootstrap.sh"; exit 1; }
  echo "1/3 career-ops holen → $TARGET"
  git clone -q "$CAREER_OPS_REPO" "$TARGET"
  tag=$(git -C "$TARGET" tag -l 'career-ops-v*' --sort=-v:refname | head -n 1)
  [ -n "$tag" ] || { echo "Kein career-ops-Release-Tag gefunden"; exit 1; }
  git -C "$TARGET" checkout -q -B main "$tag"
  echo "    Release $tag"
  echo "2/3 Addon holen"
  git clone -q "$ADDON_REPO" "$TARGET/addon"
  if [ -n "${ADDON_REF:-}" ]; then git -C "$TARGET/addon" checkout -q "$ADDON_REF"; fi
  echo "    Addon $(git -C "$TARGET/addon" rev-parse --short HEAD)"
  echo "3/3 installieren"
  (cd "$TARGET" && npm install --no-audit --no-fund --loglevel=error)
  sh "$TARGET/addon/install.sh"
  echo
  echo "Nächster Schritt: cd $TARGET && claude   (die Einrichtung des Profils startet automatisch)"
}
main "$@"
