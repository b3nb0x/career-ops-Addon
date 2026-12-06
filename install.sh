#!/bin/sh
# Installiert das career-agent Addon in eine career-ops-Installation. Mehrfach ausführbar.
#   1. addon/ liegt im career-ops-Ordner (kopiert oder per git clone)
#   2. sh addon/install.sh
# Ändert keine career-ops-Datei: nur .git/info/exclude, addon/node_modules und systemd-Benutzerdienste.
set -eu
ADDON=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$ADDON")
NODE=$(command -v node) || { echo "node nicht gefunden"; exit 1; }
UNITS="$HOME/.config/systemd/user"

[ -f "$ROOT/update-system.mjs" ] || { echo "Kein career-ops-Ordner: $ROOT (addon/ muss im career-ops-Ordner liegen)"; exit 1; }
echo "career-ops: $ROOT ($("$NODE" "$ROOT/update-system.mjs" status))"

# 1. Für das career-ops-git unsichtbar machen (lokal, keine getrackte Datei)
EXCL="$ROOT/.git/info/exclude"
grep -qx 'addon/' "$EXCL" 2>/dev/null || echo 'addon/' >> "$EXCL"

# 2. Abhängigkeiten + Tests (der Grundcode muss installiert sein: npm install im career-ops-Ordner)
[ -d "$ROOT/node_modules" ] || (cd "$ROOT" && npm install --no-audit --no-fund)
(cd "$ADDON" && npm ci --no-audit --no-fund --loglevel=error)
(cd "$ADDON" && npm test >/dev/null) || { echo "Addon-Tests fehlgeschlagen: cd addon && npm test"; exit 1; }
echo "Addon-Tests ok"

# 3. Dienste: Addon-GUI (127.0.0.1:3101) und täglicher Lauf 07:30 (ADDON_NO_SERVICES=1 überspringt das, z. B. für Tests)
if [ "${ADDON_NO_SERVICES:-}" = 1 ]; then echo "Dienste übersprungen (ADDON_NO_SERVICES=1)"; echo "Fertig."; exit 0; fi
mkdir -p "$UNITS"
cat > "$UNITS/career-agent-addon.service" <<UNIT
[Unit]
Description=career-agent Addon-GUI (127.0.0.1:3101, im Netz über nginx /addon/)

[Service]
Type=simple
WorkingDirectory=$ROOT
ExecStart=$NODE $ADDON/web/server.mjs
UMask=0077
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
UNIT
cat > "$UNITS/career-agent-daily.service" <<UNIT
[Unit]
Description=career-agent: Update (mit Rollback) + tägliche Stellensuche + Bewerbungsliste

[Service]
Type=oneshot
WorkingDirectory=$ROOT
Environment=NODE=$NODE
UMask=0077
ExecStart=/bin/sh -c 'exec $ADDON/daily.sh >> $ROOT/data/scan.log 2>&1'
TimeoutStartSec=40min
UNIT
cat > "$UNITS/career-agent-daily.timer" <<UNIT
[Unit]
Description=career-agent täglich um 07:30 (wird nach dem Einschalten nachgeholt)

[Timer]
OnCalendar=*-*-* 07:30 Europe/Berlin
Persistent=true

[Install]
WantedBy=timers.target
UNIT
mkdir -p "$ROOT/data"
systemctl --user daemon-reload
systemctl --user enable --now career-agent-daily.timer >/dev/null
systemctl --user enable career-agent-addon.service >/dev/null
systemctl --user restart career-agent-addon.service
loginctl show-user "$USER" -p Linger 2>/dev/null | grep -q yes || echo "Hinweis: damit die Dienste ohne Anmeldung laufen: sudo loginctl enable-linger $USER"
if systemctl --user is-enabled career-ops-daily.timer >/dev/null 2>&1; then
  echo "Hinweis: alter Timer career-ops-daily ist noch aktiv (doppelter Scan). Abschalten: systemctl --user disable --now career-ops-daily.timer"
fi

# 4. Netzzugang: nginx muss /addon/ an 127.0.0.1:3101 weiterreichen
SITE="$ROOT/output/deploy/nginx-run/site.conf"
if [ -f "$SITE" ] && grep -q 'location /addon/' "$SITE"; then
  echo "nginx: /addon/ ist eingerichtet"
else
  echo "nginx: noch einzurichten (Block 'location /addon/ { proxy_pass http://127.0.0.1:3101/; ... }', siehe addon/README.md)"
fi
echo "Fertig. Addon-GUI lokal: http://127.0.0.1:3101/"
