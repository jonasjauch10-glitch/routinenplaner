// Automatische Prüfung der App. Start: node tests/run.js  (braucht Playwright mit Chromium)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const only = process.argv[2];
const mode = { status: 200, hang: false, drop: false };
const server = http.createServer((q, s) => {
  if (mode.drop) { q.socket.destroy(); return; }
  if (mode.hang) return; // Server antwortet nie (schlechtes Netz)
  if (mode.status !== 200) { s.writeHead(mode.status); s.end('kaputt'); return; }
  const p = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, p.endsWith('/') ? p + 'index.html' : p);
  fs.readFile(f, (e, d) => { s.writeHead(e ? 404 : 200, { 'Content-Type': TYPES[path.extname(f)] || 'text/plain' }); s.end(e ? '' : d); });
});
const tests = [];
const test = (name, fn, opt) => tests.push({ name, fn, opt: opt || {} });
const NOW = new Date('2026-12-23T12:00:00+01:00'); // Mittwoch
const click = (p, a, extra = '') => p.locator(`[data-a="${a}"]${extra}`).first().click();

// ---------- Rhythmen ----------
test('Zwei-Tages-Takt läuft über Wochen- und Jahreswechsel und Zeitumstellung', async (p) => {
  const bad = await p.evaluate(() => {
    const g = findR('gel'); g.start = fromIso('2026-12-21'); const out = [];
    for (let i = 0; i < 400; i++) if (occurs(g, g.start + i) !== (i % 2 === 0)) out.push(i);
    return out;
  });
  assert.deepEqual(bad, []);
});
test('Alle 2 Wochen und Kalenderwoche 53', async (p) => {
  assert.deepEqual(await p.evaluate(() => {
    const r = { start: fromIso('2026-12-23'), rep: 'weeks', n: 2, wd: days7(2), subs: [] };
    return [0, 7, 14, 21, 28].map((k) => occurs(r, r.start + k)).concat([kw(fromIso('2026-12-31')), kw(fromIso('2027-01-04'))]);
  }), [true, false, true, false, true, 53, 1]);
});
test('Startdatum in der Zukunft bleibt nach Neustart erhalten', async (p) => {
  const want = await p.evaluate(() => { findR('gel').start = todayN() + 5; save(); return todayN() + 5; });
  await p.reload();
  assert.equal(await p.evaluate(() => findR('gel').start), want);
});
test('Neues Startdatum gilt auch nach einem Rhythmus-Neustart', async (p) => {
  const r = await p.evaluate(() => { const g = findR('gel'); g.start = today - 2; postpone(g, today, true); return today; });
  await p.evaluate(() => { actions.edit({ dataset: { id: 'gel' } }); ui.draft.start = today; actions.save(); });
  assert.deepEqual(await p.evaluate((t) => [t, t + 1, t + 2].map((n) => occurs(findR('gel'), n)), r), [true, false, true]);
});

// ---------- Verschieben ----------
test('Verschieben auf einen Tag, der selbst verschoben wurde, verliert die Aufgabe nicht', async (p) => {
  assert.equal(await p.evaluate(() => { const r = { ...findR('gel'), id: 'x', rep: 'daily', start: today - 3 }; st.routines.push(r); postpone(r, today + 1, false); postpone(r, today, false); return occurs(r, today + 1); }), true);
});
test('Haarmaske bleibt beim Verschieben von Samstag auf Sonntag dabei', async (p) => {
  assert.deepEqual(await p.evaluate(() => { const r = findR('hair'); const sa = today + 3; postpone(r, sa, false); return subsFor(r, sa + 1).map((s) => s.label); }), ['Shampoo', 'Spülung', 'Haarmaske']);
});
test('Verschobener einmaliger Termin lässt sich umdatieren, ohne doppelt zu erscheinen', async (p) => {
  assert.deepEqual(await p.evaluate(() => {
    const r = { ...findR('gel'), id: 'x', rep: 'once', start: today }; st.routines.push(r); postpone(r, today, false);
    actions.edit({ dataset: { id: 'x' } }); ui.draft.start = today + 5; actions.save();
    return [0, 1, 2, 3, 4, 5, 6].filter((k) => occurs(findR('x'), today + k));
  }), [5]);
});
test('Rückgängig macht nur das Verschieben rückgängig, keine späteren Häkchen', async (p) => {
  await p.evaluate(() => { postpone(findR('hair'), today, false); setDone(findR('trash'), today + 1, true); actions.undo(); });
  assert.equal(await p.evaluate(() => taskOf(findR('trash'), today + 1).isDone), true);
});

// ---------- Offen von gestern ----------
// Gestern (Di 22.12.) offen: „Fenster putzen“ (Di), alle 2 Tage „Gießen“; „Zähne“ täglich steht heute sowieso an
const missed = (p) => p.evaluate(() => {
  const mk = (id, name, o) => st.routines.push({ ...findR('trash'), id, name, start: today - 1, skips: {}, extra: {}, ...o });
  mk('fen', 'Fenster putzen', { wd: days7(1) }); mk('gie', 'Gießen', { rep: 'days', n: 2 }); mk('zae', 'Zähne', { rep: 'daily' });
  setDone(findR('hair'), today - 2, true); goTo(today); render();
});
const names = (p) => p.locator('.missed .nm').allInnerTexts();
test('Offen von gestern: zeigt Verpasstes, aber nichts, was heute ohnehin ansteht', async (p) => {
  await missed(p); assert.deepEqual(await names(p), ['Fenster putzen', 'Gießen']);
  await p.evaluate(() => { goTo(today - 1); render(); }); assert.deepEqual(await names(p), []);
});
test('Offen von gestern: bei frischer Installation leer', async (p) => {
  await p.evaluate(() => { findR('trash').wd = days7(1); render(); }); assert.deepEqual(await names(p), []);
});
test('Offen von gestern: abhaken gilt für gestern und lässt sich zurücknehmen', async (p) => {
  await missed(p); await click(p, 'missDone', '[data-id="fen"]');
  assert.deepEqual([await names(p), await p.evaluate(() => taskOf(findR('fen'), today - 1).isDone)], [['Gießen'], true]);
  await click(p, 'undo'); assert.equal((await names(p)).length, 2);
});
test('Offen von gestern: auf heute holen und verwerfen', async (p) => {
  await missed(p); await click(p, 'missMove', '[data-id="fen"]');
  assert.equal(await p.locator('.card[data-swipe="fen"]').count(), 1);
  await click(p, 'missMove', '[data-id="gie"]'); assert.match(await p.locator('#sheet').innerText(), /auf heute verschieben/);
  await click(p, 'pp', '[data-v="1"]');
  assert.deepEqual(await p.evaluate(() => [0, 1, 2].map((k) => occurs(findR('gie'), today + k))), [true, false, true]);
  await click(p, 'undo'); await click(p, 'skipOne', '[data-id="gie"]');
  assert.deepEqual([await names(p), await p.evaluate(() => occurs(findR('gie'), today + 1))], [[], true]);
});

// ---------- Backup-Erinnerung ----------
const bk = (p, js) => p.evaluate((js) => { eval(js); render(); return document.querySelectorAll('.bkup').length; }, js);
test('Backup-Erinnerung kommt nach einer Woche, danach alle 30 Tage', async (p) => {
  assert.equal(await bk(p, ''), 0);
  assert.equal(await bk(p, 'st.done={[today-6]:{gel:true}}'), 0);
  assert.equal(await bk(p, 'st.done={[today-7]:{gel:true}}'), 1);
  assert.equal(await bk(p, 'st.backupAt=today-29'), 0);
  assert.equal(await bk(p, 'st.backupAt=today-30'), 1);
  assert.equal(await bk(p, 'goTo(today+1)'), 0);
});
test('Backup-Erinnerung: „Später“ gibt eine Woche Ruhe, Sichern erledigt sie', async (p) => {
  await bk(p, 'st.backupAt=today-40'); await click(p, 'backupLater');
  assert.equal(await p.locator('.bkup').count(), 0);
  assert.equal(await bk(p, 'today+=6;goTo(today)'), 0); assert.equal(await bk(p, 'today+=1;goTo(today)'), 1);
  const [d] = await Promise.all([p.waitForEvent('download'), click(p, 'exportData')]);
  const data = JSON.parse(fs.readFileSync(await d.path(), 'utf8'));
  assert.equal(data.routines.length, 4); assert.equal(await p.locator('.bkup').count(), 0);
});

// ---------- Formular ----------
test('Fehlender Name: Hinweis ist sichtbar, auch wenn man unten steht', async (p) => {
  await click(p, 'add'); for (let i = 0; i < 4; i++) await click(p, 'subadd');
  await p.evaluate(() => { const c = document.getElementById('content'); c.scrollTop = c.scrollHeight; });
  await click(p, 'save'); await p.waitForTimeout(400);
  const b = await p.locator('.err').boundingBox();
  assert.ok(b && b.y > 0 && b.y < 700, 'Hinweis bei y=' + (b && b.y));
});
test('„Nächste Termine“ zeigt keine vergangenen Tage', async (p) => {
  await click(p, 'goList'); await click(p, 'edit', '[data-id="hair"]');
  assert.match(await p.locator('#preview').innerText(), /^Mi 23\.12\., Sa 26\.12\./);
});
test('+ im Kalender übernimmt den gewählten Tag', async (p) => {
  await click(p, 'goCal'); await p.locator('.cday[aria-label^="Mittwoch 30. Dez"]').click(); await click(p, 'add');
  assert.equal(await p.locator('[data-f=start]').inputValue(), '2026-12-30');
});
test('Teil-Schritt erscheint, wenn sein einziger Tag aus der Routine entfernt wird', async (p) => {
  assert.equal(await p.evaluate(() => { actions.edit({ dataset: { id: 'hair' } }); ui.draft.wd = days7(0, 2); actions.save(); return subsFor(findR('hair'), today).length; }), 3);
});
test('Hervorgehobener Teil-Schritt wird mit seinem eigenen Namen angezeigt', async (p) => {
  await p.evaluate(() => { findR('gel').start = today; findR('gel').subs = [{ id: 'a', label: 'Peeling', only: days7(), hl: true }]; save(); });
  await click(p, 'goCal');
  const t = await p.locator('.calday').innerText();
  assert.ok(t.includes('Peeling') && !t.includes('Haarmaske'), t);
});

// ---------- Bedienung ----------
test('Zurück-Taste: Formular → Liste → Heute, statt die App zu schließen', async (p) => {
  await click(p, 'goList'); await click(p, 'edit', '[data-id="hair"]');
  await p.goBack().catch(() => {}); await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => ui.view), 'list');
  await p.goBack().catch(() => {}); await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => ui.view), 'today');
});
test('Zurück-Taste schließt zuerst die Löschabfrage; App-Knöpfe hinterlassen keine toten Schritte', async (p) => {
  await click(p, 'goList'); await click(p, 'edit', '[data-id="hair"]'); await click(p, 'askDel');
  await p.goBack().catch(() => {}); await p.waitForTimeout(150);
  assert.deepEqual(await p.evaluate(() => [ui.view, document.getElementById('sheet').hidden]), ['form', true]);
  await click(p, 'cancel'); await click(p, 'goToday'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => (history.state && history.state.d) || 0), 0);
});
test('Wischen rechts hakt ab, links verschiebt', async (p) => {
  const swipe = async (dx) => { const b = await p.locator('.card .title').first().boundingBox(); const x = b.x + b.width / 2, y = b.y + 20; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx / 2, y, { steps: 4 }); await p.mouse.move(x + dx, y, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(500); };
  await swipe(170); assert.equal(await p.evaluate(() => taskOf(findR('hair'), today).isDone), true);
  await p.evaluate(() => { setDone(findR('hair'), today, false); render(); });
  await swipe(-170); assert.deepEqual(await p.evaluate(() => [occurs(findR('hair'), today), occurs(findR('hair'), today + 1)]), [false, true]);
});
test('Zwei offene Fenster überschreiben sich nicht gegenseitig', async (p, ctx) => {
  const q = await ctx.newPage(); await q.goto(p.url());
  await q.evaluate(() => { setDone(findR('hair'), today, true); }); await p.waitForTimeout(200);
  await p.evaluate(() => { setDone(findR('trash'), today + 1, true); });
  assert.equal(await p.evaluate(() => { const s = JSON.parse(localStorage.getItem(KEY)); return !!s.done[today]['hair:s1']; }), true);
});
test('Alle Ansichten öffnen ohne Fehler, nichts ragt seitlich heraus', async (p) => {
  await p.evaluate(() => { findR('wash').name = 'Donaudampfschifffahrtsgesellschaftskapitänsmütze waschen und bügeln'; findR('wash').wd = days7(0, 1, 2, 3, 4, 5, 6); findR('wash').imp = true; st.soonOpen = true; save(); });
  for (const s of ['actions.goToday()', 'actions.goCal()', 'actions.goList()', 'actions.add()', 'actions.goMore()', ...['design', 'soon', 'push', 'backup', 'help', 'about'].map((x) => `actions.goMore();ui.sub='${x}'`)]) {
    const w = await p.evaluate((s) => { eval(s); render(); return [...document.querySelectorAll('#app *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.right > innerWidth + 1; }).map((e) => e.className).slice(0, 3); }, s);
    assert.deepEqual(w, [], s);
  }
});

// ---------- Daten ----------
test('Unvollständiges oder kaputtes Backup macht die App nicht unbrauchbar', async (p) => {
  await p.evaluate(() => { pendingImport = JSON.parse('{"routines":[{"id":"\\"><img src=x>","name":"Test"},null],"done":null}'); actions.doImport(); });
  await p.reload();
  assert.ok(await p.locator('.nav').count());
  assert.equal(await p.locator('#app img').count(), 0);
});
test('Beschädigter Speicher: Original wird aufgehoben statt überschrieben', async (p) => {
  await p.evaluate(() => localStorage.setItem('routinenplaner.v1', '{"routines":[{"name":"Alt"'));
  await p.reload();
  assert.ok(await p.evaluate(() => Object.keys(localStorage).some((k) => (localStorage.getItem(k) || '').includes('"Alt"'))));
});
test('Backup laden behält die Push-Anmeldung dieses Handys; Backup enthält sie nicht', async (p) => {
  await p.evaluate(() => { st.push = false; const b = JSON.parse(JSON.stringify(st)); b.push = true; b.pushId = 'fremd'; b.pushUrl = 'https://boese.example'; pendingImport = b; actions.doImport(); });
  assert.deepEqual(await p.evaluate(() => [!!st.push, st.pushId || null, st.pushUrl || null]), [false, null, null]);
});
test('Bestehende Daten bleiben beim Update unverändert', async (p) => {
  const old = await p.evaluate(() => { const s = seed(); s.routines[0].skips = { 20810: true }; s.routines[0].extra = { 20811: true }; s.routines[3].anchors = [20812]; s.routines[1].off = { 20815: true }; s.routines[1].imp = true; s.routines[2].pre = 30; s.done = { 20810: { gel: true, 'hair:s1': false } }; s.push = true; s.pushId = 'abcdefghijklmnopqrst'; s.pushUrl = 'https://x.workers.dev'; s.soonOpen = true; localStorage.setItem('routinenplaner.v1', JSON.stringify(s)); return s; });
  await p.reload();
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('routinenplaner.v1'))), old);
});

// ---------- Offline ----------
const swReady = (p) => p.evaluate(async () => { await navigator.serviceWorker.ready; }).then(() => p.waitForTimeout(500));
test('Offline startet die App', async (p) => {
  await swReady(p); await p.reload(); mode.status = 503;
  await p.reload(); assert.ok(await p.locator('.nav').count(), 'nach Serverfehler');
  mode.drop = true; await p.reload(); assert.ok(await p.locator('.nav').count(), 'ohne Netz');
}, { sw: true });
test('Sehr langsames Netz: App startet trotzdem in wenigen Sekunden', async (p) => {
  await swReady(p); await p.reload(); mode.hang = true;
  await p.reload({ timeout: 12000, waitUntil: 'domcontentloaded' }); assert.ok(await p.locator('.nav').count());
}, { sw: true });
test('Offline meldet der Update-Check nicht fälschlich „aktuell“', async (p, ctx) => {
  await swReady(p); await p.reload();
  const chk = async () => { await p.evaluate(() => { actions.goMore(); ui.sub = 'about'; ui.upd = null; render(); }); await p.waitForTimeout(400); return p.evaluate(() => ui.upd); };
  assert.equal(await chk(), 'ok'); mode.drop = true; assert.equal(await chk(), 'off');
}, { sw: true });

// ---------- Push ----------
test('Abhaken und App sofort schließen: Erinnerung wird trotzdem abgemeldet', async (p) => {
  const r = await p.evaluate(async () => {
    const calls = []; window.fetch = async (u, o) => { calls.push(JSON.parse(o.body)); return new Response('{"ok":true}'); };
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://p.example/1' }) } }) } });
    st.push = true; st.pushUrl = 'https://x.example'; st.pushId = 'abcdefghijklmnopqrst';
    setDone(findR('gel'), findR('gel').start + 2 * Math.ceil((today - findR('gel').start) / 2), true);
    Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 300)); return calls.length;
  });
  assert.equal(r, 1);
});
test('Verlorene Push-Anmeldung wird automatisch erneuert', async (p) => {
  const r = await p.evaluate(async () => {
    let subs = 0; const calls = [];
    window.fetch = async (u) => { calls.push(u); return new Response(u.endsWith('/vapid') ? '{"key":"QUJD"}' : '{"ok":true}'); };
    Object.defineProperty(Notification, 'permission', { value: 'granted', configurable: true });
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => null, subscribe: async () => { subs++; return { endpoint: 'https://p.example/2' }; } } }) } });
    st.push = true; st.pushUrl = 'https://x.example'; st.pushId = 'abcdefghijklmnopqrst'; await syncPush();
    return [subs, calls.some((u) => u.endsWith('/schedule'))];
  });
  assert.deepEqual(r, [1, true]);
});
test('Ausschalten ohne Netz meldet das Handy trotzdem ab', async (p) => {
  assert.equal(await p.evaluate(async () => {
    let un = 0; window.fetch = async () => { throw new Error('offline'); };
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://p.example/1', unsubscribe: async () => { un++; } }) } }) } });
    st.push = true; st.pushUrl = 'https://x.example'; await disablePush(); return un;
  }), 1);
});
async function pushInSw({ local, pending, fail }) {
  const shown = [], opts = [], sent = [], store = new Map(), h = {};
  const res = (o) => ({ json: async () => JSON.parse(JSON.stringify(o)), clone() { return this; } });
  store.set('config', res({ url: 'https://x.example', id: 'id', silent: false }));
  if (local) store.set('items', res(local));
  const cache = { match: async (k) => store.get(k), put: async (k, v) => { store.set(k, v instanceof Response ? res(await v.clone().json()) : v); }, addAll: async () => {} };
  const reg = { showNotification: async (t, o) => { shown.push(t); opts.push(o); }, getNotifications: async () => [], pushManager: { getSubscription: async () => ({ endpoint: 'https://p.example/1' }) } };
  const g = { self: { addEventListener: (n, f) => { h[n] = f; }, registration: reg, clients: { matchAll: async () => [] }, location: { origin: 'https://a.example' } }, caches: { open: async () => cache, match: async (k) => store.get(k) },
    fetch: async (u, o) => { if (fail) throw new Error('offline'); if (o && o.body) sent.push(JSON.parse(o.body)); return res({ items: pending || [] }); }, Response, Request, URL, Date, Promise, Set, encodeURIComponent, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), g);
  const fire = async () => { let w; h.push({ waitUntil: (x) => { w = x; } }); await w; };
  const done = async (tag) => { let w; h.notificationclick({ action: 'done', notification: { tag, close() {} }, waitUntil: (x) => { w = x; } }); await w; };
  await fire(); return { shown, fire, opts, sent, store, done };
}
test('Push zeigt den richtigen Text auch ohne Netz', async () => {
  const { shown } = await pushInSw({ local: [{ t: Date.now() - 5000, title: 'Gesichtsgel', body: '', tag: 'g-1' }, { t: Date.now() + 9e6, title: 'Später', body: '', tag: 's-1' }], fail: true });
  assert.deepEqual(shown, ['Gesichtsgel']);
});
test('Push zeigt dieselbe Erinnerung nicht zweimal; Test-Push zeigt nur den Test', async () => {
  const now = Date.now(), it = { t: now - 5000, title: 'Gesichtsgel', body: '', tag: 'g-1' };
  const { shown, fire } = await pushInSw({ local: [it], pending: [it, { t: now, title: 'Test', body: '', tag: 'test' }] });
  await fire(); assert.deepEqual(shown, ['Gesichtsgel', 'Test']);
});
test('Benachrichtigung hat „Erledigt“, der Test-Push nicht', async () => {
  const now = Date.now();
  const { opts } = await pushInSw({ local: [{ t: now - 5000, title: 'A', body: '', tag: 'gel-20810' }] });
  const b = await pushInSw({ pending: [{ t: now, title: 'Test', body: '', tag: 'test' }] });
  assert.deepEqual([opts[0].actions.length, b.opts[0].actions.length], [1, 0]);
});
test('„Erledigt“ auf der Vorab-Meldung bestellt auch die Hauptmeldung ab', async () => {
  const now = Date.now(), main = { t: now + 9e5, title: 'Jetzt: A', body: '', tag: 'my-id-20810' }, other = { t: now + 9e5, title: 'B', body: '', tag: 'gel-20810' };
  const w = await pushInSw({ local: [{ t: now - 5000, title: 'In 15 Min.: A', body: '', tag: 'my-id-20810-pre' }, main, other], pending: [{ ...main, t: now }] });
  await w.done('my-id-20810-pre');
  assert.ok(w.store.has('tick/my-id-20810'));
  assert.deepEqual(w.sent[0].items.map((x) => x.title), ['B']);
  await w.fire(); assert.deepEqual(w.shown, ['In 15 Min.: A']); // kommt der Push trotzdem, bleibt er still
});
test('App übernimmt „Erledigt“ aus der Benachrichtigung mit allen Teil-Schritten', async (p) => {
  await p.evaluate(async () => { const c = await caches.open('routinen-config'); await c.put('tick/hair-' + today, new Response('1')); await c.put('tick/weg-' + today, new Response('1')); });
  await p.reload(); await p.waitForTimeout(400);
  assert.deepEqual(await p.evaluate(async () => [taskOf(findR('hair'), today).isDone, (await (await caches.open('routinen-config')).keys()).length, document.querySelectorAll('.doneRow').length]), [true, 0, 1]);
});
test('Erinnerungen reichen 4 Wochen, höchstens 300, die nächsten zuerst', async (p) => {
  const r = await p.evaluate(() => { const a = pushItems(); for (let i = 0; i < 15; i++) st.routines.push({ ...findR('gel'), id: 'x' + i, rep: 'daily' }); const b = pushItems(); return [a[a.length - 1].t > Date.now() + 26 * 864e5, b.length, b.every((x, i) => !i || x.t >= b[i - 1].t)]; });
  assert.deepEqual(r, [true, 300, true]);
});
test('Doppelter Push zeigt keine leere Zusatz-Meldung', async () => {
  const w = await pushInSw({ local: [{ t: Date.now() - 5000, title: 'A', body: '', tag: 'gel-20810' }] });
  await w.fire(); assert.deepEqual(w.shown, ['A']);
});
test('Gerade fällige Aufgabe wird noch mitgeschickt, solange sie offen ist', async (p) => {
  const has = () => p.evaluate(() => { const x = findR('hair'); x.time = '11:59'; return pushItems().filter((i) => i.tag === 'hair-' + today).length; });
  assert.equal(await has(), 1); await p.evaluate(() => setDone(findR('hair'), today, true)); assert.equal(await has(), 0);
});
// Push-Dienst mit nachgebautem Speicher und Wecker
function worker(status = () => 201) {
  const src = fs.readFileSync(path.join(ROOT, 'push-worker/worker.js'), 'utf8').replace('export default', 'globalThis.W =').replace('export class Device', 'globalThis.Device = class Device');
  const kv = new Map(), sent = [], objs = new Map(), clock = { add: 0 };
  class D extends Date { static now() { return Date.now() + clock.add; } }
  const g = { crypto: globalThis.crypto, TextEncoder, URL, Response, Request, btoa, Date: D, JSON, console, fetch: async (u) => { sent.push(u); const s = status(); if (!s) throw new Error('netz'); return new Response('', { status: s }); } };
  g.globalThis = g; vm.runInNewContext(src, g);
  const env = { KV: { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); }, list: async ({ prefix }) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }) } };
  const obj = (id) => { if (!objs.has(id)) { const m = new Map(), o = { alarmAt: null }; o.dev = new g.Device({ storage: { get: async (k) => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); }, deleteAll: async () => m.clear(), setAlarm: async (t) => { o.alarmAt = t; }, deleteAlarm: async () => { o.alarmAt = null; } } }, env); objs.set(id, o); } return objs.get(id); };
  env.DEVICE = { idFromName: (n) => n, get: (id) => ({ fetch: (u, o) => obj(id).dev.fetch(new Request(u, o)) }) };
  const id = 'abcdefghijklmnopqrst';
  const post = async (p, body) => (await g.W.fetch(new Request('https://w.example' + p, { method: 'POST', body: JSON.stringify({ id, ...body }) }), env)).json();
  return { kv, sent, clock, obj, id, now: () => Date.now() + clock.add, sync: (items, endpoint = 'https://gut.example/1') => post('/schedule', { sub: { endpoint }, items }), test: () => post('/test'),
    pending: async () => (await (await g.W.fetch(new Request('https://w.example/pending?id=' + id), env)).json()).items.map((x) => x.title), migrate: () => g.W.scheduled({}, env),
    ring: async (i = id) => { const o = obj(i); if (o.alarmAt == null || o.alarmAt > Date.now() + clock.add) return false; o.alarmAt = null; await o.dev.alarm(); return true; } };
}
const item = (t, title = 'A', tag = 'a-1') => ({ t, title, body: '', tag });
test('Push-Dienst: Wecker steht genau auf dem Termin und verschickt einmal', async () => {
  const w = worker(), t = w.now() + 60000; await w.sync([item(t), item(t + 9e6, 'B', 'b-1')]);
  assert.equal(w.obj(w.id).alarmAt, t); assert.equal(await w.ring(), false);
  w.clock.add = 60100; assert.equal(await w.ring(), true);
  assert.deepEqual([w.sent.length, await w.pending(), w.obj(w.id).alarmAt], [1, ['A'], t + 9e6]);
});
test('Push-Dienst: App genau zur Uhrzeit geöffnet, Erinnerung kommt trotzdem und nur einmal', async () => {
  const w = worker(), a = item(w.now() - 500); await w.sync([a]); await w.sync([a]); await w.ring();
  await w.sync([a]); await w.ring(); assert.equal(w.sent.length, 1);
});
test('Push-Dienst: bei Störung nach einer Minute erneut, Text nur einmal', async () => {
  let s = 503; const w = worker(() => s); await w.sync([item(w.now() - 1000)]); await w.ring();
  assert.equal(await w.ring(), false); w.clock.add = 61000; s = 0; await w.ring(); w.clock.add = 122000; s = 201; await w.ring();
  assert.deepEqual([w.sent.length, await w.pending(), w.obj(w.id).alarmAt], [3, ['A'], null]);
});
test('Push-Dienst: abgemeldetes Handy bekommt nichts mehr', async () => {
  const w = worker(); await w.sync([item(w.now() - 1000)]); await w.sync([], 'https://none.invalid');
  assert.deepEqual([await w.ring(), (await w.test()).error], [false, 'unknown device']);
});
test('Push-Dienst: Umzug aus dem alten Speicher verliert keine Termine', async () => {
  const w = worker(), t = w.now() + 5000, rec = JSON.stringify({ sub: { endpoint: 'https://gut.example/1' }, items: [item(t)], outbox: [] });
  w.kv.set('vapid', '{"x":1}'); w.kv.set('devices', '["x"]'); w.kv.set('dev:' + w.id, rec); await w.migrate();
  assert.deepEqual([w.obj(w.id).alarmAt, [...w.kv.keys()]], [t, ['vapid']]);
  await w.sync([item(t + 1000)]); w.kv.set('dev:' + w.id, rec); await w.migrate(); assert.equal(w.obj(w.id).alarmAt, t + 1000);
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/`;
  const br = await chromium.launch(); let fail = 0, n = 0;
  const runOne = async (t) => {
    n++;
    const ctx = await br.newContext({ viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: t.opt.sw ? 'allow' : 'block' });
    const p = await ctx.newPage(); p.setDefaultTimeout(8000); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    try {
      if (!t.opt.sw) await p.clock.setFixedTime(NOW);
      await p.goto(url); await t.fn(p, ctx); assert.deepEqual(errs, []); console.log('ok    ' + t.name);
    } catch (e) { fail++; console.log('FEHLER ' + t.name + '\n       ' + String(e.message).split('\n').slice(0, 12).join(' ').slice(0, 260)); }
    await ctx.close();
  };
  const list = tests.filter((t) => !only || t.name.includes(only));
  // Normale Tests laufen zu dritt; Offline-Tests nacheinander, weil sie den Server umschalten
  const queue = list.filter((t) => !t.opt.sw);
  await Promise.all([1, 2, 3].map(async () => { while (queue.length) await runOne(queue.shift()); }));
  for (const t of list.filter((t) => t.opt.sw)) { Object.assign(mode, { status: 200, hang: false, drop: false }); await runOne(t); }
  await br.close(); server.closeAllConnections(); server.close();
  console.log(`\n${n - fail} von ${n} bestanden`); process.exit(fail ? 1 : 0);
})();
