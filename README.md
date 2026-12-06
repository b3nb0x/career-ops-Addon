<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg"><img src="docs/images/logo-light.svg" alt="career-agent" width="320"></picture></p>

<h3 align="center">career-agent Addon</h3>
<p align="center">Erweiterungen für <a href="https://github.com/career-ops-hq/career-ops">career-ops</a> für die Jobsuche in Deutschland:<br>E-Mail, Bewerbungsnachweis, Erinnerung an Portalprofile, automatische Updates.</p>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.svg"><img src="docs/images/banner-light.svg" alt="career-agent: Addon für career-ops mit XLSX-Nachweis, E-Mail, Portalprofilen, Addon-GUI und Auto-Update mit Rollback" width="900"></picture></p>

> **Inoffizielles Addon.** Es ändert keine einzige Datei von career-ops. Der Grundcode bleibt exakt so, wie er veröffentlicht wurde, damit Updates ohne Konflikte durchlaufen. Das Addon liegt als eigener Ordner `addon/` daneben.

## Installation

```sh
curl -fsSL https://raw.githubusercontent.com/b3nb0x/career-ops-Addon/main/bootstrap.sh | sh
```

Wer ein Skript vor dem Ausführen lesen möchte:

```sh
curl -fsSLO https://raw.githubusercontent.com/b3nb0x/career-ops-Addon/main/bootstrap.sh
less bootstrap.sh && sh bootstrap.sh
```

Das Skript holt das letzte **veröffentlichte Release** von career-ops nach `~/career-agent`, klont dieses Addon nach `~/career-agent/addon` und führt `addon/install.sh` aus. Einen vorhandenen Ordner überschreibt es nie.

| Variable | Standard | Zweck |
|---|---|---|
| `TARGET` | `~/career-agent` | Zielordner |
| `ADDON_NO_SERVICES` | — | `1` = keine systemd-Dienste einrichten |
| `CAREER_OPS_REPO`, `ADDON_REPO` | GitHub | andere Quellen, zum Beispiel ein eigener Spiegel |

Voraussetzungen sind git, Node.js mit npm und unter Linux systemd für die Dienste.

**Das Addon in eine bestehende career-ops-Installation einbauen:**
`git clone https://github.com/b3nb0x/career-ops-Addon.git addon` im career-ops-Ordner ausführen, danach `sh addon/install.sh`.

## Funktionen

| | Befehl | Was es tut |
|---|---|---|
| 📄 **Bewerbungsnachweis (XLSX)** | `node addon/nachweis-xlsx.mjs [--from JJJJ-MM-TT] [--to …] [--all]` | Erstellt den Nachweis der Eigenbemühungen für Behörden. Spalten: Datum mit Datumsquelle, Arbeitgeber, Stelle, Bewerbungsart, Status, Gespräch, Absage. Kommt ohne zusätzliche Software aus. |
| ✉️ **E-Mail** | `node addon/mail.mjs test \| fetch \| send` | Funktioniert mit IMAP und SMTP bei jedem Anbieter. `fetch` liest nur und übergibt die Mails an `reply-watch.mjs` von career-ops. `send` zeigt eine Vorschau und sendet **nur nach Eingabe von „ja“ im Terminal**, legt eine Kopie unter „Gesendet“ ab und setzt den Tracker auf Applied. |
| 🔔 **Portalprofile** | `node addon/portal-profiles.mjs [done <Portal>]` | Erinnert, wann die Profile auf BA-Jobbörse, StepStone, Indeed, LinkedIn und XING zu aktualisieren sind. Die Texte schreibt der Agent, eingefügt wird von Hand. Das Addon meldet sich nie bei Portalen an. |
| 🖥️ **Addon-Oberfläche** | Dienst `career-agent-addon` | Nachweis herunterladen, Portalstatus und gesendete Mails ansehen. Läuft auf `127.0.0.1:3101` neben der career-ops-Oberfläche. |
| 🔄 **Auto-Update mit Rollback** | Timer `career-agent-daily`, 07:30 | Spielt neue career-ops-Releases ein und führt danach die Addon-Tests aus. Schlägt etwas fehl, rollt es das Update **automatisch zurück**. Danach laufen Stellensuche und Export. |

## So dockt das Addon an

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-dark.svg"><img src="docs/images/architecture-light.svg" alt="So dockt das Addon an: career-ops bleibt unverändert, das Addon greift nur über lib/core.mjs zu" width="900"></picture></p>

```
career-agent/              career-ops, unverändert (git status bleibt leer)
└── addon/                 dieses Repo: eigenes git, für career-ops unsichtbar (.git/info/exclude)
    ├── lib/core.mjs       einzige Stelle, an der das Addon Grundcode importiert
    ├── nachweis-xlsx.mjs · mail.mjs · portal-profiles.mjs
    ├── web/server.mjs     Addon-Oberfläche
    ├── daily.sh           Update → Tests → bei Fehler Rollback → Scan → Export
    ├── install.sh         Abhängigkeiten, Tests, Dienste (mehrfach ausführbar)
    └── bootstrap.sh       Einrichtung in einem Schritt
```

Bewertung, CVs und Tracker bleiben Aufgabe von career-ops. Das Addon liest den Tracker und schreibt nur über die Werkzeuge von career-ops hinein, zum Beispiel `set-status.mjs`.

## Einrichtung

**E-Mail:** In die `.env` im career-agent-Ordner eintragen:

```
MAIL_USER=du@example.de
MAIL_PASS=…
MAIL_IMAP_HOST=imap.example.de      # GMX: imap.gmx.net · web.de: imap.web.de · IONOS: imap.ionos.de · Gmail: imap.gmail.com
MAIL_SMTP_HOST=smtp.example.de      # GMX: mail.gmx.net · web.de: smtp.web.de · IONOS: smtp.ionos.de · Gmail: smtp.gmail.com
# optional: MAIL_IMAP_PORT=993  MAIL_SMTP_PORT=465 (oder 587)  MAIL_FROM="Name <adresse>"
```

Danach prüfen mit `node addon/mail.mjs test`.

**Zugriff aus dem Netz:** Die Oberflächen haben keine eigene Anmeldung und lauschen deshalb nur auf 127.0.0.1. Für den Zugriff aus dem Heimnetz gehört ein Reverse-Proxy mit HTTPS und Passwort davor, zum Beispiel nginx:

```nginx
location = /addon { return 301 /addon/; }
location /addon/ { proxy_pass http://127.0.0.1:3101/; proxy_set_header Host $http_host; }
location /       { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $http_host; }   # career-ops-Oberfläche
```

Die Addon-Oberfläche nimmt nur Anfragen an, deren `Host` eine IP-Adresse oder `localhost` ist (Schutz gegen DNS-Rebinding). Rufst du sie über einen Namen auf (z. B. `https://box.lan:8443/addon/`), trag ihn in der Unit ein: `Environment=ADDON_ALLOWED_HOSTS=box.lan`.

## Wenn ein Update zurückgerollt wurde

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-dark.svg"><img src="docs/images/flow-light.svg" alt="Täglicher Ablauf: Update, Tests, bei Fehler Rollback, dann Scan und Export" width="820"></picture></p>

Dann existiert `data/UPDATE-PROBLEM.txt`, und in `data/scan.log` steht ein Eintrag mit `[daily]`. Führe `cd addon && npm test` aus. Meist ist nur `lib/core.mjs` an die geänderte Schnittstelle von career-ops anzupassen.

Die zurückgerollte Version steht in `data/UPDATE-REJECTED` und wird nicht jeden Tag erneut eingespielt; löschst du die Datei, versucht es der nächste Lauf wieder. Scheitert der Rollback selbst, sagt `UPDATE-PROBLEM.txt` das ausdrücklich, und der Timer-Lauf endet mit Fehler (`systemctl --user status career-agent-daily`).

## Grundsätze

- **Nichts geht ohne dich raus.** Bewerbungen und Mails verschickst du selbst, das Addon sendet nur nach deiner Bestätigung im Terminal.
- **Keine Portal-Automatisierung.** Es gibt keine Logins und kein Scraping hinter einer Anmeldung, wegen der Nutzungsbedingungen der Portale.
- **Lokal.** Daten verlassen den Rechner nur über deinen eigenen Mailserver.

## Tests

```sh
cd addon && npm test
```

## Herkunft

Addon: MIT, siehe [`LICENSE`](LICENSE). career-ops stammt von [@santifer](https://github.com/santifer) und der career-ops-Community (MIT).
