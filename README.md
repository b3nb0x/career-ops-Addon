# career-agent Addon

career-ops bleibt unverändert, und dieses Addon dockt daran an. Der Ordner steht in `.git/info/exclude`. Deshalb sieht git ihn nicht, und ein career-ops-Update fasst ihn nie an.

| Datei | Zweck |
|---|---|
| `nachweis-xlsx.mjs` | Erstellt den Nachweis der Eigenbemühungen als XLSX für Behörden: `node addon/nachweis-xlsx.mjs [--from …] [--to …] [--all]` |
| `mail.mjs` | Prüft das Postfach (`test`), ruft Mails nur lesend ab (`fetch`) und sendet erst nach Bestätigung im Terminal (`send`) |
| `portal-profiles.mjs` | Erinnert, wann die Portalprofile zu aktualisieren sind: `node addon/portal-profiles.mjs [done <Portal>]` |
| `web/server.mjs` | Addon-Oberfläche unter `https://<server>/addon/` (Dienst `career-agent-addon`, Port 127.0.0.1:3101) |
| `daily.sh` | Täglicher Lauf um 07:30 (Timer `career-agent-daily`): Update, Addon-Tests, bei Fehler Rollback, dann Scan und Export |
| `lib/core.mjs` | Einzige Stelle, an der das Addon Grundcode importiert |

## Zugangsdaten für E-Mail (`.env` im Ordner career-agent)

```
MAIL_USER=du@example.de
MAIL_PASS=…
MAIL_IMAP_HOST=…          # z. B. imap.ionos.de
MAIL_SMTP_HOST=…          # z. B. smtp.ionos.de
# optional: MAIL_IMAP_PORT=993  MAIL_SMTP_PORT=465 (oder 587)  MAIL_FROM="Name <adresse>"
```

## Wenn ein Update zurückgerollt wurde

Dann existiert `data/UPDATE-PROBLEM.txt`, und in `data/scan.log` steht ein Eintrag mit `[daily]`. Führe `cd addon && npm test` aus. Meist ist nur `lib/core.mjs` an die geänderte Schnittstelle anzupassen.

## Installieren

1. career-ops installieren (`git clone https://github.com/career-ops-hq/career-ops.git`, danach `npm install`).
2. Den Addon-Ordner als `addon/` in den career-ops-Ordner legen:
   `git clone <addon-repo> career-ops/addon`, oder den Ordner kopieren.
3. `sh addon/install.sh` ausführen.
   - Es blendet den Ordner für git aus und installiert die Abhängigkeiten.
   - Es führt die Tests aus und richtet die Dienste ein (`career-agent-addon`, Timer `career-agent-daily`).
   - Es meldet, ob nginx `/addon/` schon weiterleitet.

Das Skript lässt sich gefahrlos wiederholen, zum Beispiel nach einem Restore oder einer Reparatur.
