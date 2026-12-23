# Routinen

Wochen- und Routinenplaner fürs Handy (Web-App / PWA).

**App öffnen:** https://jonasjauch10-glitch.github.io/routinenplaner/

Installieren auf Android: Link in Chrome öffnen → Menü (⋮) → „Zum Startbildschirm hinzufügen“ / „App installieren“.

Alle Daten bleiben nur auf dem Gerät (localStorage).

## Prüfen und veröffentlichen

1. `node tests/run.js` prüft Rhythmen, Bedienung, Daten, Offline und Push (braucht Playwright).
2. Bei jeder Änderung hochzählen: `?v=` in `index.html` und `sw.js`, `CACHE` in `sw.js`, `APP_VERSION` in `app.js` und `version.json`.
3. Alles auf `main` ist sofort live. `push-worker/worker.js` wird getrennt bei Cloudflare eingespielt (KV-Bindung `KV`, Durable-Object-Bindung `DEVICE`).
