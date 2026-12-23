'use strict';
/* Routinenplaner: alle Daten liegen nur im Speicher dieses Geräts (localStorage). */

const KEY = 'routinenplaner.v1';
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WDL = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MON = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'];
const DAY = 864e5;
let booted = false, pushTimer = null, toastTimer = null, undoSnap = null, pendingImport = null;
const IMP = '<span class="imp" aria-label="wichtig">!</span>';
const PUSH_DEFAULT = 'https://routinen-push.jonasjauch10.workers.dev';

// ---------- Datum: ein Tag = ganze Zahl (Tage seit 1.1.1970), keine Zeitzonen-Fallen ----------
const dn = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
const todayN = () => dn(new Date());
const dateOf = (n) => new Date(n * DAY);
const wdOf = (n) => (((n + 3) % 7) + 7) % 7; // 0 = Montag
const isoOf = (n) => dateOf(n).toISOString().slice(0, 10);
const fromIso = (s) => {
  const p = String(s).split('-').map(Number);
  if (p.length < 3 || p.some(isNaN)) return null;
  return Math.floor(Date.UTC(p[0], p[1] - 1, p[2]) / DAY);
};
const dayNum = (n) => dateOf(n).getUTCDate();
const monName = (n) => MON[dateOf(n).getUTCMonth()];
const fmtShort = (n) => WD[wdOf(n)] + ' ' + dayNum(n) + '.' + (dateOf(n).getUTCMonth() + 1) + '.';
const kw = (n) => {
  const t = dateOf(n);
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const days7 = (...ix) => WD.map((_, i) => ix.includes(i));

// ---------- Startdaten ----------
function seed() {
  const t0 = todayN();
  const S0 = t0 - wdOf(t0); // Montag dieser Woche
  const base = () => ({ start: S0, n: 1, rem: true, paused: false, skips: {}, extra: {}, anchors: [], subs: [] });
  return {
    v: 1, theme: 'auto', done: {},
    routines: [
      Object.assign(base(), { id: 'hair', name: 'Haare waschen', time: '07:30', rep: 'week', wd: days7(0, 2, 5),
        subs: [{ id: 's1', label: 'Shampoo', only: days7(), hl: false }, { id: 's2', label: 'Spülung', only: days7(), hl: false }, { id: 's3', label: 'Haarmaske', only: days7(5), hl: true }] }),
      Object.assign(base(), { id: 'wash', name: 'Wäsche', time: '11:00', rep: 'week', wd: days7(6), rem: false }),
      Object.assign(base(), { id: 'trash', name: 'Müll rausbringen', time: '19:00', rep: 'week', wd: days7(3) }),
      Object.assign(base(), { id: 'gel', name: 'Gesichtsgel', time: '21:30', rep: 'days', n: 2, wd: days7() })
    ]
  };
}

// Bringt gespeicherte Daten oder Backups in eine gültige Form, damit fehlende Felder die App nie abstürzen lassen
function normalize(data) {
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!isObj(data) || !Array.isArray(data.routines)) return null;
  const obj = (x) => isObj(x) ? x : {};
  const okId = (x) => typeof x === 'string' && /^[\w-]{1,40}$/.test(x);
  const week = (x) => WD.map((_, i) => !!(Array.isArray(x) && x[i]));
  const t0 = todayN();
  const out = Object.assign({}, data, { done: obj(data.done), theme: ['auto', 'light', 'dark'].includes(data.theme) ? data.theme : 'auto' });
  Object.keys(out.done).forEach((n) => { if (!isObj(out.done[n])) delete out.done[n]; });
  out.routines = data.routines.filter(isObj).map((r) => {
    const q = Object.assign({}, r, {
      id: okId(r.id) ? r.id : uid(), name: String(r.name || 'Ohne Namen'),
      time: /^\d\d:\d\d$/.test(r.time) ? r.time : '',
      start: Number.isInteger(r.start) ? r.start : t0 - wdOf(t0),
      rep: ['once', 'daily', 'days', 'week', 'weeks'].includes(r.rep) ? r.rep : 'week',
      n: Math.max(1, r.n | 0), wd: week(r.wd), skips: obj(r.skips), extra: obj(r.extra),
      anchors: Array.isArray(r.anchors) ? r.anchors.filter(Number.isInteger) : [],
      subs: (Array.isArray(r.subs) ? r.subs : []).filter(isObj).map((x) => Object.assign({}, x, { id: okId(x.id) ? x.id : uid(), label: String(x.label || ''), only: week(x.only), hl: !!x.hl }))
    });
    if ('off' in r) q.off = obj(r.off);
    if ('pre' in r) q.pre = Math.max(0, r.pre | 0);
    return q;
  });
  return out;
}
function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return seed();
  let data = null;
  try { data = normalize(JSON.parse(raw)); } catch (e) {}
  if (data) return data;
  try { localStorage.setItem(KEY + '.defekt', raw); } catch (e) {} // Original aufheben, nicht verlieren
  return seed();
}
let st;
try { st = load(); } catch (e) { st = seed(); }
const save = () => {
  if (undoSnap) { undoSnap = null; document.getElementById('toast').hidden = true; } // „Rückgängig“ gilt nur für die letzte Änderung
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { setTimeout(() => toast('Speichern fehlgeschlagen: Speicher voll?'), 0); }
  schedulePushSync();
};
save();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// Ansicht (wird nicht gespeichert)
let today = todayN();
const ui = { view: 'today', sel: today, ws: today - wdOf(today), open: {}, draft: null, back: 'today', confirmDel: false, err: '' };

// ---------- Regeln ----------
function occurs(r, n) {
  if (r.paused) return false;
  if (r.off && r.off[n]) return false;
  if (r.skips && r.skips[n]) return false;
  if (r.extra && r.extra[n]) return true;
  if (n < r.start) return false;
  const N = Math.max(1, r.n | 0);
  switch (r.rep) {
    case 'once': return n === r.start;
    case 'daily': return true;
    case 'days': {
      const a = Math.max(r.start, ...(r.anchors || []).filter((x) => x <= n));
      return (n - a) % N === 0;
    }
    case 'weeks': {
      const b = r.start - wdOf(r.start);
      if (Math.floor((n - b) / 7) % N !== 0) return false;
      return !!r.wd[wdOf(n)];
    }
    default: return !!r.wd[wdOf(n)];
  }
}
function ruleText(r) {
  const d = WD.filter((_, i) => r.wd[i]).join(', ') || 'kein Tag';
  switch (r.rep) {
    case 'once': return 'Einmalig am ' + fmtShort(r.start);
    case 'daily': return 'Täglich';
    case 'days': return r.n == 1 ? 'Täglich' : 'Alle ' + r.n + ' Tage';
    case 'weeks': return (r.n == 1 ? 'Jede Woche: ' : 'Alle ' + r.n + ' Wochen: ') + d;
    default: return d;
  }
}
// Bei verschobenen Terminen steht in extra[n] der ursprüngliche Tag: seine Teil-Schritte (z. B. Haarmaske) kommen mit
const subsFor = (r, n) => {
  const from = r.extra && typeof r.extra[n] === 'number' ? r.extra[n] : n;
  return r.subs.filter((s) => s.label && (!s.only.some(Boolean) || s.only[wdOf(n)] || s.only[wdOf(from)]));
};
const maskHtml = (t) => t.hasMask ? ` <span class="mask">+ ${esc(t.subs.filter((s) => s.hl).map((s) => s.label).join(', '))}</span>` : '';
const doneOf = (n) => st.done[n] || (st.done[n] = {});
function taskOf(r, n) {
  const subs = subsFor(r, n);
  const D = st.done[n] || {};
  const isDone = subs.length ? subs.every((s) => D[r.id + ':' + s.id]) : !!D[r.id];
  return { r, subs, isDone, hasMask: subs.some((s) => s.hl) };
}
const tasksFor = (n) => st.routines.filter((r) => occurs(r, n)).map((r) => taskOf(r, n)).sort((a, b) => (a.r.time || '99').localeCompare(b.r.time || '99'));
const period = (t) => { const h = parseInt(t, 10); return isNaN(h) ? 'Jederzeit' : h < 12 ? 'Morgens' : h < 18 ? 'Tagsüber' : 'Abends'; };
const findR = (id) => st.routines.find((r) => r.id === id);

function setDone(r, n, val) {
  const D = doneOf(n);
  const subs = subsFor(r, n);
  if (subs.length) subs.forEach((s) => { D[r.id + ':' + s.id] = val; }); else D[r.id] = val;
  save();
}

// ---------- Icons ----------
const I = {
  check: (s, w) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  bell: (s) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>`,
  star: (s) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.4 7.6H22l-6.2 4.6 2.4 7.6L12 17.2l-6.2 4.6 2.4-7.6L2 9.6h7.6z"/></svg>`,
  left: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  right: (s) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`,
  x: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  moon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
  sun: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  plus: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  today: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/></svg>',
  list: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>',
  gear: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  cal: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  more: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  trash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>'
};

// ---------- Design (hell/dunkel) ----------
const mq = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => st.theme === 'dark' || (st.theme === 'auto' && mq.matches);
function applyTheme() {
  document.documentElement.dataset.theme = isDark() ? 'dark' : 'light';
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = isDark() ? '#141618' : '#F5F5F2'; m.removeAttribute('media'); });
}
mq.addEventListener && mq.addEventListener('change', () => { applyTheme(); });

// ---------- Ansichten ----------
const app = document.getElementById('app');

function navHtml() {
  return `<nav class="nav">
<button class="navbtn ${ui.view === 'today' ? 'on' : ''}" data-a="goToday">${I.today}Heute</button>
<button class="navbtn ${ui.view === 'cal' ? 'on' : ''}" data-a="goCal">${I.cal}Kalender</button>
<button class="fab" data-a="add" aria-label="Neue Aufgabe">${I.plus}</button>
<button class="navbtn ${ui.view === 'list' ? 'on' : ''}" data-a="goList">${I.list}Routinen</button>
<button class="navbtn ${ui.view === 'more' ? 'on' : ''}" data-a="goMore">${I.more}Mehr</button>
</nav>`;
}

function cardHtml(t, n) {
  const r = t.r;
  const key = n + '-' + r.id;
  const subs = t.subs.map((s) => {
    const d = !!(st.done[n] || {})[r.id + ':' + s.id];
    return `<button class="sub ${d ? 'done' : ''} ${s.hl ? 'hl' : ''}" data-a="sub" data-id="${r.id}" data-sub="${s.id}" aria-pressed="${d}"><span class="box">${d ? I.check(11, 4) : ''}</span>${esc(s.label)}${s.hl && !d ? I.star(13) : ''}</button>`;
  }).join('');
  const detail = ui.open[key] ? `<div class="detail"><span class="rule">${esc(ruleText(r))}${r.time ? ' · ' + esc(r.time) : ''}${r.rem && r.pre ? ' · Vorab ' + r.pre + ' Min.' : ''}</span>
<div class="dbtns"><button class="bell ${r.rem ? 'on' : ''}" data-a="rem" data-id="${r.id}" aria-label="Erinnerung ${r.rem ? 'ausschalten' : 'einschalten'}">${I.bell(18)}</button>
<button class="link muted" data-a="skipOne" data-id="${r.id}">Diesen Termin auslassen</button>
<button class="link" data-a="edit" data-id="${r.id}">Bearbeiten</button></div></div>` : '';
  return `<div class="swipe"><div class="swipe-bg"><span class="l">Erledigt</span><span class="r">Morgen</span></div>
<div class="card" data-swipe="${r.id}">
<div class="row"><button class="circle" data-a="toggle" data-id="${r.id}" aria-label="${esc(r.name)} abhaken"><span></span></button>
<button class="title" data-a="expand" data-id="${r.id}" aria-expanded="${!!ui.open[key]}"><span class="nm">${esc(r.name)}${r.imp ? ' ' + IMP : ''}</span><span class="tm">${esc(r.time || '')}</span></button></div>
${subs ? `<div class="subs">${subs}</div>` : ''}${detail}</div></div>`;
}

// Gestern liegen gebliebene Aufgaben. Was heute ohnehin wieder ansteht (z. B. täglich), wird nicht doppelt gezeigt.
function missedTasks() {
  if (!Object.keys(st.done).length) return []; // frisch installiert: es gibt noch kein Gestern
  return tasksFor(today - 1).filter((t) => !t.isDone && !occurs(t.r, today));
}
function missedHtml() {
  const ts = missedTasks(), y = today - 1;
  return ts.length ? '<div class="sec">Offen von gestern</div><div class="missed">' + ts.map((t) => `<div class="cprev">
<button class="circle sm" data-a="missDone" data-id="${t.r.id}" aria-label="${esc(t.r.name)} für gestern abhaken"><span></span></button>
<div class="ctx"><span class="nm">${esc(t.r.name)}${maskHtml(t)}</span><span class="tm">Gestern${t.r.time ? ', ' + esc(t.r.time) + ' Uhr' : ''}</span></div>
<button class="link" data-a="missMove" data-id="${t.r.id}">Auf heute</button>
<button class="x" data-a="skipOne" data-id="${t.r.id}" data-n="${y}" aria-label="${esc(t.r.name)} verwerfen">${I.x}</button></div>`).join('') + '</div>' : '';
}

// ---------- Backup-Erinnerung: nach 30 Tagen ohne Backup (beim ersten Mal nach einer Woche), „Später“ = 7 Tage Ruhe ----------
function backupDue() {
  if (st.backupLater > today) return false;
  if (Number.isInteger(st.backupAt)) return today - st.backupAt >= 30;
  const first = Math.min(...Object.keys(st.done).map(Number));
  return today - first >= 7;
}
const backupText = () => Number.isInteger(st.backupAt) ? 'Letztes Backup: ' + (st.backupAt === today ? 'heute' : dayNum(st.backupAt) + '. ' + monName(st.backupAt) + ' ' + dateOf(st.backupAt).getUTCFullYear()) : 'Noch kein Backup gespeichert';
const backupHtml = () => backupDue() ? `<section class="bkup"><div class="bktx"><span class="mic">${MI.backup}</span><span><b>Zeit für ein Backup</b><small>${backupText()}</small></span></div>
<div class="btnrow"><button class="btn" data-a="backupLater">Später</button><button class="btn primary" data-a="exportData">Jetzt sichern</button></div></section>` : '';
function backupDone() { st.backupAt = today; delete st.backupLater; save(); render(true); }

function renderToday() {
  const n = ui.sel;
  const all = tasksFor(n);
  const open = all.filter((t) => !t.isDone), done = all.filter((t) => t.isDone);
  const rel = n - today;
  const eyebrow = rel === 0 ? 'Heute' : rel === 1 ? 'Morgen' : rel === -1 ? 'Gestern' : WDL[wdOf(n)];
  const title = (Math.abs(rel) <= 1 ? WDL[wdOf(n)] + ', ' : '') + dayNum(n) + '. ' + monName(n);
  const a = ui.ws, b = ui.ws + 6;
  const wl = 'KW ' + kw(a) + ' · ' + (monName(a) === monName(b) ? dayNum(a) + '.–' + dayNum(b) + '. ' + monName(b) : dayNum(a) + '. ' + monName(a) + ' – ' + dayNum(b) + '. ' + monName(b));
  const strip = WD.map((w, j) => {
    const d = a + j;
    const ts = tasksFor(d);
    const allDone = ts.length && ts.every((t) => t.isDone);
    const dots = ts.slice(0, 4).map((t) => `<span class="dot ${allDone || t.hasMask ? 'acc' : ''}"></span>`).join('');
    return `<button class="day ${d === n ? 'active' : ''} ${d === today ? 'istoday' : ''}" data-a="pick" data-n="${d}" aria-label="${WDL[j]} ${dayNum(d)}. ${monName(d)}"><span class="wd">${w}</span><span class="dt">${dayNum(d)}</span><span class="dots">${dots}</span></button>`;
  }).join('');
  const sections = ['Morgens', 'Tagsüber', 'Abends', 'Jederzeit'].map((p) => {
    const ts = open.filter((t) => period(t.r.time) === p);
    return ts.length ? `<div class="sec">${p}</div>` + ts.map((t) => cardHtml(t, n)).join('') : '';
  }).join('');
  const doneHtml = done.length ? '<div class="sec">Erledigt</div>' + done.map((t) => `<button class="doneRow" data-a="toggle" data-id="${t.r.id}" aria-label="${esc(t.r.name)} wieder öffnen"><span class="ck">${I.check(12, 3.5)}</span><span class="nm">${esc(t.r.name)}</span><span class="tm">${esc(t.r.time || '')}</span></button>`).join('') : '';
  const drawer = drawerHtml(n, rel);
  const pct = all.length ? Math.round(done.length / all.length * 100) : 0;
  app.innerHTML = `<header class="head"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1></div>
<button class="iconbtn round" data-a="theme" aria-label="${isDark() ? 'Helles Design' : 'Dunkles Design'}">${isDark() ? I.sun : I.moon}</button></header>
<div class="weekrow"><button class="arrow" data-a="prevWeek" aria-label="Vorherige Woche">${I.left}</button>
<span class="weeklabel">${wl}${n !== today ? '<button class="chip-today" data-a="goToday">Heute</button>' : ''}</span>
<button class="arrow" data-a="nextWeek" aria-label="Nächste Woche">${I.right(18)}</button></div>
<div class="strip" id="strip">${strip}</div>
<div class="progress"><div class="bar"><div style="width:${pct}%"></div></div><span>${all.length ? done.length + '/' + all.length : '–'}</span></div>
<main class="content" id="content">${all.length ? '' : '<div class="empty">Nichts geplant. Freier Tag.</div>'}${rel === 0 ? backupHtml() + missedHtml() : ''}${sections}${doneHtml}</main>
${drawer}${navHtml()}`;
}

const relLabel = (d) => d === today ? 'Heute' : d === today + 1 ? 'Morgen' : d === today + 2 ? 'Übermorgen' : d > today ? 'in ' + (d - today) + ' Tagen' : 'vor ' + (today - d) + ' Tagen';
function soonItems(n) {
  const out = [];
  if ((st.soonMode || 'next') === 'important') {
    for (let d = n + 1; d <= n + 60 && out.length < 3; d++) tasksFor(d).forEach((t) => { if (t.r.imp && out.length < 3) out.push({ d, t }); });
  } else {
    for (let d = n + 1; d <= n + 2; d++) tasksFor(d).forEach((t) => out.push({ d, t }));
  }
  return out;
}
function drawerHtml(n) {
  const items = soonItems(n);
  const open = !!st.soonOpen;
  const imp = (st.soonMode || 'next') === 'important';
  const cards = items.map(({ d, t }, i) => {
    const details = [t.r.time || 'jederzeit'];
    if (t.subs.length) details.push(t.subs.map((s) => esc(s.label)).join(', '));
    return `<button class="scard" data-a="pick" data-n="${d}"><span class="sbadge ${d === items[0].d ? 'first' : ''}"><small>${relLabel(d)}</small><b>${WD[wdOf(d)]} ${dayNum(d)}.</b></span>
<span class="stx"><span class="nm">${esc(t.r.name)}${t.r.imp ? ' ' + IMP : ''}</span><span class="dt">${details.join(' <i>•</i> ')}${maskHtml(t)}</span></span>${I.right(18)}</button>`;
  }).join('');
  const empty = imp ? 'Keine wichtigen Termine in den nächsten 60 Tagen. Markiere Routinen beim Bearbeiten als „Wichtig“.' : n === today ? 'Morgen und übermorgen ist nichts geplant.' : 'An den zwei Tagen danach ist nichts geplant.';
  return `<section class="drawer ${open ? 'open' : ''}" id="drawer">
<div class="dhead" id="dhead"><span class="grab"></span>
<button class="dtoggle" data-a="drawerToggle" aria-expanded="${open}">${I.cal}<span class="dtitle">${imp ? 'Wichtig' : 'Demnächst'}</span><span class="dcount"><span></span>${items.length} ${items.length === 1 ? 'Termin' : 'Termine'}</span></button>
<button class="iconbtn" data-a="soonMode" aria-label="Anzeige einstellen">${I.gear}</button></div>
<div class="dbody">${cards || `<div class="hint" style="padding:4px 6px 8px">${empty}</div>`}</div></section>`;
}

function renderList() {
  const item = (r) => `<div class="rcard ${r.paused ? 'paused' : ''}"><button class="main" data-a="edit" data-id="${r.id}" aria-label="${esc(r.name)} bearbeiten"><span class="nm">${esc(r.name)}${r.imp ? ' ' + IMP : ''}</span><span class="dt">${esc(ruleText(r))} · ${r.time ? esc(r.time) : 'jederzeit'}${r.subs.length ? ' · ' + r.subs.length + ' Teil-Schritte' : ''}</span></button>
${r.paused ? '' : `<button class="bell ${r.rem ? 'on' : ''}" data-a="rem" data-id="${r.id}" style="margin-right:6px" aria-label="Erinnerung ${esc(r.name)} ${r.rem ? 'ausschalten' : 'einschalten'}">${I.bell(20)}</button>`}</div>`;
  const act = st.routines.filter((r) => !r.paused), pau = st.routines.filter((r) => r.paused);
  app.innerHTML = `<header class="head"><div><div class="eyebrow">${act.length} aktiv${pau.length ? ' · ' + pau.length + ' pausiert' : ''}</div><h1>Routinen</h1></div></header>
<main class="content" id="content" style="gap:8px">${act.map(item).join('')}${act.length ? '' : '<div class="empty">Noch keine Routinen. Tippe auf +.</div>'}
${pau.length ? '<div class="sec">Pausiert</div>' + pau.map(item).join('') : ''}
<div class="hint">Antippen zum Bearbeiten, Pausieren oder Löschen. Glocke = Erinnerung.</div>
</main>${navHtml()}`;
}

const APP_VERSION = '1.5.1';
const SVG = (p, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const MI = {
  design: SVG('<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.3-1.7-.4-1.2.4-2.3 1.7-2.3H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10.5" cy="7" r="1"/><circle cx="15.5" cy="7.5" r="1"/>'),
  soon: SVG('<rect x="3" y="4.5" width="18" height="16" rx="3"/><path d="M3 9.5h18M8 3v3M16 3v3M8 14h3"/>'),
  push: SVG('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>'),
  backup: SVG('<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/>'),
  help: SVG('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'),
  about: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.1"/>'),
  chev: SVG('<path d="M9 6l6 6-6 6"/>', 18),
  back: SVG('<path d="M15 6l-6 6 6 6"/>', 20)
};
const MORE = [
  ['design', 'Design', 'Farbschema & Dark Mode'],
  ['soon', 'Demnächst zeigt', 'Vorschau-Inhalte anpassen'],
  ['push', 'Erinnerungen', 'Benachrichtigungen & Test-Push'],
  ['backup', 'Datensicherung', 'Backup speichern & laden'],
  ['help', 'Hilfe & Wischgesten', 'Anleitung & Bedienungstipps'],
  ['about', 'Über die App', `Version ${APP_VERSION} & Updates`]
];
const choice = (on, act, v, title, sub) => `<button class="choice ${on ? 'on' : ''}" data-a="${act}" data-v="${v}"><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="tick">${on ? I.check(18, 3) : ''}</span></button>`;
const helpRow = (ic, a, b) => `<div class="hrow"><span class="hic">${ic}</span><span><b>${a}</b><small>${b}</small></span></div>`;

function renderMore() {
  const sub = MORE.find((x) => x[0] === ui.sub);
  if (!sub) {
    app.innerHTML = `<header class="head"><div><div class="eyebrow">Einstellungen</div><h1>Mehr</h1></div></header>
<main class="content" id="content">
<section class="panel"><div class="ptitle">Einstellungen<small>Untermenüs für alle Bereiche</small></div>
${MORE.map((x) => `<button class="mrow" data-a="openSub" data-v="${x[0]}"><span class="mic">${MI[x[0]]}</span><span class="mtx"><b>${x[1]}</b><small>${x[2]}</small></span><span class="mch">${MI.chev}</span></button>`).join('')}
</section>
<div class="hint center">Alles wird dauerhaft nur auf diesem Handy gespeichert.</div>
</main>${navHtml()}`;
    return;
  }
  let body = '';
  if (ui.sub === 'design') {
    body = `<section class="panel pad">${choice(st.theme === 'auto', 'setTheme', 'auto', 'Automatisch (System)', 'Folgt der Einstellung deines Handys')}${choice(st.theme === 'light', 'setTheme', 'light', 'Hell', '')}${choice(st.theme === 'dark', 'setTheme', 'dark', 'Dunkel', 'Anthrazit, augenschonend am Abend')}</section>`;
  } else if (ui.sub === 'soon') {
    const md = st.soonMode || 'next';
    body = `<section class="panel pad">${choice(md === 'next', 'setSoonM', 'next', 'Nächste Termine', 'Routinen für morgen und übermorgen')}${choice(md === 'important', 'setSoonM', 'important', 'Wichtige Termine', 'Die nächsten 3 als wichtig markierten Routinen')}</section>
<div class="hint">Gilt für die ausziehbare Leiste „Demnächst“ in der Heute-Ansicht. Eine Routine markierst du beim Anlegen oder Bearbeiten über den Schalter „Wichtig“.</div>`;
  } else if (ui.sub === 'push') {
    if (!pushSupported()) body = '<div class="hint">Dieser Browser kann keine Push-Erinnerungen. Nutze Chrome und installiere die App auf dem Startbildschirm.</div>';
    else {
      const blocked = st.push && Notification.permission !== 'granted', on = st.push && !blocked;
      body = `<section class="panel pad">
<label class="switchrow"><span>Erinnerungen sind ${blocked ? 'blockiert' : on ? 'aktiv' : 'inaktiv'}<small>${blocked ? 'Erlaube Benachrichtigungen in den Handy-Einstellungen' : 'Für Routinen mit Glocke und Uhrzeit'}</small></span><input type="checkbox" data-f="pushMain" ${on ? 'checked' : ''}></label>
<button class="btn" data-a="pushTest" ${on ? '' : 'disabled'}>Test-Benachrichtigung senden</button>
</section>
<div class="sec">Ton</div>
<section class="panel pad">${choice(!st.pushSilent, 'setSilent', '0', 'Standard-Ton', 'Ton und Vibration wie bei deinem Handy eingestellt')}${choice(!!st.pushSilent, 'setSilent', '1', 'Lautlos', 'Benachrichtigung erscheint ohne Ton')}</section>
<div class="hint">Bereits abgehakte oder ausgelassene Termine erinnern nicht. Mit „Erledigt“ in der Benachrichtigung hakst du die ganze Aufgabe ab, ohne die App zu öffnen. Öffne die App mindestens alle 4 Wochen einmal, damit die Termine aktuell bleiben.</div>`;
    }
  } else if (ui.sub === 'backup') {
    body = `<section class="panel pad"><button class="btn primary" data-a="exportData">Backup speichern / exportieren</button><button class="btn" data-a="importData">Backup laden / importieren</button><small class="mut">${backupText()}</small></section>
<div class="hint">Alle Routinen, Häkchen und Einstellungen liegen dauerhaft im Speicher dieses Handys. Das Backup ist eine Datei, mit der du alles nach einem Browser-Reset oder auf einem neuen Handy wiederherstellst. Beim Laden wird der aktuelle Stand ersetzt. Etwa einmal im Monat erinnert dich „Heute“ ans Sichern.</div>`;
  } else if (ui.sub === 'help') {
    body = `<div class="sec">Wischgesten am Tag</div><section class="panel pad">
${helpRow('👉', 'Nach rechts wischen', 'Aufgabe als erledigt abhaken, sie wandert nach unten')}
${helpRow('👈', 'Nach links wischen', 'Aufgabe auf morgen verschieben')}</section>
<div class="sec">Demnächst-Leiste</div><section class="panel pad">
${helpRow('⬆', 'Nach oben ziehen oder antippen', 'Vorschau für die nächsten Tage ausklappen')}
${helpRow('⬇', 'Nach unten schieben', 'Vorschau minimieren für mehr Platz')}
${helpRow('⚙', 'Zahnrad', 'Zwischen nächsten und wichtigen Terminen wählen')}</section>
<div class="sec">Routinen verwalten</div><section class="panel pad">
${helpRow('👆', 'Name einer Aufgabe antippen', 'Zeigt Rhythmus, Erinnerung und den Button „Bearbeiten“')}
${helpRow('📅', 'Tag in der Wochenleiste antippen', 'Zeigt direkt diesen Tag, Pfeile wechseln die Woche')}
${helpRow('↩', '„Heute“ unten antippen', 'Springt von überall zurück zum heutigen Tag')}</section>
<div class="sec">Ausnahmen</div><section class="panel pad">
${helpRow('⏳', 'Offen von gestern', 'Kreis = gestern erledigt, „Auf heute“ = heute nachholen, ✕ = verwerfen')}
${helpRow('✕', 'Einzelnen Termin auslassen', 'Name antippen, dann „Diesen Termin auslassen“. Er fällt einmalig aus, die Serie bleibt.')}
${helpRow('♻', 'Wiederherstellen', 'In „Routine bearbeiten“ unter „Ausgelassene Termine“')}</section>`;
  } else if (ui.sub === 'about') {
    const u = ui.upd || 'check';
    const badge = u === 'new' ? '<span class="badge warn">Update verfügbar</span><button class="btn" data-a="reloadApp">Jetzt aktualisieren</button>'
      : u === 'ok' ? `<span class="badge ok">${I.check(14, 3)} Auf dem neuesten Stand</span><small class="mut">Letzter Check: Heute, ${ui.updAt}</small>`
      : u === 'off' ? '<span class="badge">Offline, kein Check möglich</span>' : '<span class="badge">Suche nach Updates …</span>';
    body = `<section class="panel pad about"><img src="icons/icon-192.png" alt="" width="64" height="64"><b class="aname">RoutinenPlaner</b><small class="mut">Version v${APP_VERSION}</small>${badge}</section>
<div class="sec">Datenschutz</div><section class="panel pad"><div class="hrow"><span class="hic">🔒</span><span><b>Lokal & Offline-First</b><small>Routinen und Fortschritt bleiben nur auf diesem Handy. Für Erinnerungen gehen nur Name und Uhrzeit der nächsten Termine an deinen eigenen Push-Dienst.</small></span></div></section>
<div class="sec">Neu in v${APP_VERSION}</div><section class="panel pad"><ul class="clog"><li>Erinnerungen kommen pünktlich, auch wenn die App gerade offen ist</li><li>Knopf „Erledigt“ direkt in der Benachrichtigung</li><li>Erinnerungen reichen 4 Wochen im Voraus</li><li>Monatliche Erinnerung ans Backup</li><li>„Offen von gestern“: verpasste Aufgaben abhaken, nachholen oder verwerfen</li><li>Zurück-Taste des Handys funktioniert in der App</li><li>Verschieben: keine verlorenen Aufgaben, Haarmaske wandert mit</li><li>Zuverlässigere Erinnerungen, auch bei schlechtem Netz</li><li>Schneller Start bei langsamer Verbindung</li><li>Backup und Daten besser abgesichert</li></ul></section>`;
    if (!ui.upd) checkUpdate();
  }
  app.innerHTML = `<header class="head"><div><button class="backlink" data-a="backSub">${MI.back}Mehr</button><h1>${sub[1]}</h1></div></header>
<main class="content" id="content">${body}</main>${navHtml()}`;
}

function checkUpdate() {
  ui.upd = 'check';
  fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json()).then((j) => {
    ui.upd = j.version === APP_VERSION ? 'ok' : 'new';
    ui.updAt = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }).catch(() => { ui.upd = 'off'; }).then(() => { if (ui.view === 'more' && ui.sub === 'about') render(true); });
}

const MONL = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
function renderCal() {
  const y = ui.cy, mo = ui.cm;
  const first = Math.floor(Date.UTC(y, mo, 1) / DAY), last = Math.floor(Date.UTC(y, mo + 1, 0) / DAY);
  const start = first - wdOf(first), end = last + (6 - wdOf(last));
  const sel = ui.csel;
  let rows = '';
  for (let w = start; w <= end; w += 7) {
    rows += `<div class="kw">${kw(w)}</div>`;
    for (let n = w; n < w + 7; n++) {
      const ts = tasksFor(n);
      const allDone = ts.length && ts.every((t) => t.isDone);
      const dots = ts.slice(0, 3).map((t) => `<span class="dot ${allDone || t.hasMask ? 'acc' : ''}"></span>`).join('') + (ts.length > 3 ? '<span class="more">+</span>' : '');
      const out = n < first || n > last;
      rows += `<button class="cday ${out ? 'out' : ''} ${wdOf(n) >= 5 ? 'we' : ''} ${n === today ? 'istoday' : ''} ${n === sel ? 'sel' : ''}" data-a="calPick" data-n="${n}" aria-label="${WDL[wdOf(n)]} ${dayNum(n)}. ${monName(n)}, ${ts.length} Routinen"><span class="dn">${dayNum(n)}</span><span class="dots">${dots}</span></button>`;
    }
  }
  const ts = tasksFor(sel);
  const list = ts.length ? ts.map((t) => `<div class="cprev ${t.isDone ? 'done' : ''}">
<button class="circle sm" data-a="toggle" data-id="${t.r.id}" data-n="${sel}" aria-label="${esc(t.r.name)} ${t.isDone ? 'wieder öffnen' : 'abhaken'}">${t.isDone ? `<span class="ck">${I.check(12, 3.5)}</span>` : '<span></span>'}</button>
<div class="ctx"><span class="nm">${esc(t.r.name)}${maskHtml(t)}</span><span class="tm">${t.r.time ? esc(t.r.time) + ' Uhr' : 'jederzeit'}</span></div>
<button class="link muted" data-a="skipOne" data-id="${t.r.id}" data-n="${sel}">Auslassen</button></div>`).join('') : '<div class="empty" style="padding:16px 8px">Nichts geplant.</div>';
  const isNow = y === dateOf(today).getUTCFullYear() && mo === dateOf(today).getUTCMonth() && sel === today;
  app.innerHTML = `<header class="head"><div><div class="eyebrow">Kalender</div><h1 class="cal">${MONL[mo]} ${y}</h1></div>
<div class="calnav">${isNow ? '' : '<button class="chip-today" data-a="calToday">Heute</button>'}<button class="iconbtn" data-a="prevMonth" aria-label="Vorheriger Monat">${I.left}</button><button class="iconbtn" data-a="nextMonth" aria-label="Nächster Monat">${I.right(18)}</button></div></header>
<main class="content" id="content" style="gap:10px">
<div class="calgrid" id="calgrid"><div class="kwh">KW</div>${WD.map((w, i) => `<div class="wdh ${i >= 5 ? 'we' : ''}">${w}</div>`).join('')}${rows}</div>
<div class="calday"><div class="cdh"><span>${WDL[wdOf(sel)]}, ${dayNum(sel)}. ${MONL[dateOf(sel).getUTCMonth()]}</span><button class="link" data-a="pick" data-n="${sel}">Zum Tag ›</button></div>${list}</div>
</main>${navHtml()}`;
}
const setCal = (n) => { const d = dateOf(n); ui.cy = d.getUTCFullYear(); ui.cm = d.getUTCMonth(); ui.csel = n; };
const shiftMonth = (k) => {
  let y = ui.cy, mo = ui.cm + k;
  if (mo < 0) { mo = 11; y--; } if (mo > 11) { mo = 0; y++; }
  ui.cy = y; ui.cm = mo;
  const f = Math.floor(Date.UTC(y, mo, 1) / DAY);
  const t = dateOf(today);
  ui.csel = t.getUTCFullYear() === y && t.getUTCMonth() === mo ? today : f;
};

// Neues Startdatum oder neue Wiederholung: alte Verschiebungen und Rhythmus-Neustarts gelten nicht mehr
function withRhythm(d) {
  const old = d.id && findR(d.id);
  if (!old || (old.start === d.start && old.rep === d.rep)) return d;
  const past = (o) => Object.fromEntries(Object.entries(o || {}).filter(([n]) => +n < today));
  return Object.assign({}, d, { anchors: [], skips: past(d.skips), extra: past(d.extra) });
}
function previewText(d) {
  const occ = [];
  const r = withRhythm(Object.assign({}, d, { paused: false })), from = Math.max(d.start, today);
  for (let i = from; i < from + 800 && occ.length < 4; i++) if (occurs(r, i)) occ.push(fmtShort(i));
  return occ.length ? occ.join(', ') : 'keine';
}

function renderForm() {
  const d = ui.draft;
  const weekly = d.rep === 'week' || d.rep === 'weeks';
  const reps = [['once', 'Einmalig'], ['daily', 'Täglich'], ['days', 'Alle X Tage'], ['week', 'Wochentage'], ['weeks', 'Alle X Wochen']]
    .map((x) => `<button class="chip ${d.rep === x[0] ? 'on' : ''}" data-a="rep" data-v="${x[0]}" aria-pressed="${d.rep === x[0]}">${x[1]}</button>`).join('');
  const wd = WD.map((w, i) => `<button class="wdc ${d.wd[i] ? 'on' : ''}" data-a="wd" data-i="${i}" aria-pressed="${!!d.wd[i]}">${w}</button>`).join('');
  const subs = d.subs.map((s, j) => {
    const qs = WD.map((_, q) => q).filter((q) => !weekly || d.wd[q]);
    const any = qs.some((q) => s.only[q]);
    const cols = Math.max(1, qs.length);
    const showOnly = d.rep !== 'once' && qs.length > 1;
    return `<div class="subcard"><div class="top"><input class="inp" data-f="sublabel" data-j="${j}" value="${esc(s.label)}" placeholder="z. B. Spülung" aria-label="Teil-Schritt">
<button class="star ${s.hl ? 'on' : ''}" data-a="subhl" data-j="${j}" aria-label="Hervorheben" aria-pressed="${s.hl}">${I.star(18)}</button>
<button class="x" data-a="subdel" data-j="${j}" aria-label="Teil-Schritt entfernen">${I.x}</button></div>
${showOnly ? `<div class="only">Nur an<div class="g" style="grid-template-columns:repeat(${cols},minmax(0,1fr));${cols < 5 ? 'max-width:' + cols * 52 + 'px' : ''}">${qs.map((q) => `<button class="wdc ${s.only[q] ? 'on' : ''}" data-a="subonly" data-j="${j}" data-i="${q}" aria-pressed="${!!s.only[q]}">${WD[q]}</button>`).join('')}</div></div>
<div class="onlyhint">${any ? 'Erscheint nur an diesen Tagen.' : 'Kein Tag gewählt: erscheint an jedem Termin.'}</div>` : ''}</div>`;
  }).join('');
  const edit = d.id ? `<label class="switchrow"><span>Routine pausieren<small>${d.paused ? 'Pausiert: erscheint nicht im Plan' : 'Aktiv: erscheint im Plan'}</small></span><input type="checkbox" role="switch" data-f="paused" ${d.paused ? 'checked' : ''}></label>
<div class="sep"></div>
<button class="delbtn" data-a="askDel">${I.trash}Routine löschen</button>` : '';
  app.innerHTML = `<header class="fhead"><h1>${d.id ? 'Routine bearbeiten' : 'Neue Aufgabe'}</h1><button class="iconbtn" data-a="cancel" aria-label="Schließen">${I.x}</button></header>
<main class="content form" id="content">
<label class="field">Name<input class="inp" data-f="name" value="${esc(d.name)}" placeholder="z. B. Pflanzen gießen" autocomplete="off"></label>
${ui.err === 'name' ? '<div class="err">Bitte gib einen Namen ein.</div>' : ''}
<div class="grid2"><label class="field">Startdatum<input class="inp" type="date" data-f="start" value="${isoOf(d.start)}"></label>
<label class="field">Uhrzeit (optional)<input class="inp" type="time" data-f="time" value="${esc(d.time)}"></label></div>
<div class="field">Wiederholung<div class="chips">${reps}</div>
${d.rep === 'days' || d.rep === 'weeks' ? `<label class="nrow">Alle <input class="inp" type="number" inputmode="numeric" min="1" data-f="n" value="${d.n}"> ${d.rep === 'weeks' ? 'Wochen' : 'Tage'}</label>` : ''}
${weekly ? `<div class="wdgrid">${wd}</div>` : ''}
${ui.err === 'wd' ? '<div class="err" style="margin-top:0">Bitte mindestens einen Tag wählen.</div>' : ''}
<div class="preview"><b>Nächste Termine: </b><span id="preview">${previewText(d)}</span></div></div>
<div class="field">Teil-Schritte (optional)${subs}<button class="addsub" data-a="subadd">+ Teil-Schritt</button></div>
<label class="switchrow"><span>Wichtig ${IMP}<small>Erscheint in „Demnächst“ im Modus „Wichtige Termine“</small></span><input type="checkbox" data-f="imp" ${d.imp ? 'checked' : ''}></label>
<label class="switchrow"><span>Push-Erinnerung<small>${st.push ? 'Kommt zur Uhrzeit (nur mit Uhrzeit)' : 'Erst unter „Mehr → Erinnerungen“ einschalten'}</small></span><input type="checkbox" data-f="rem" ${d.rem ? 'checked' : ''}></label>
${d.rem && d.time ? `<div class="field">Vorab-Erinnerung<div class="chips">${[0, 10, 15, 30, 60].map((p) => `<button class="chip ${(d.pre || 0) === p ? 'on' : ''}" data-a="pre" data-v="${p}" aria-pressed="${(d.pre || 0) === p}">${p ? p + ' Min.' : 'Aus'}</button>`).join('')}</div>
${d.pre ? `<div class="onlyhint">Du bekommst „In ${d.pre} Min.: ${esc(d.name || 'Aufgabe')}“ und zur Uhrzeit „Jetzt: ${esc(d.name || 'Aufgabe')}“.</div>` : ''}</div>` : ''}
${offHtml(d)}
${edit}
</main>
<footer class="ffoot"><button class="btn" data-a="cancel">Abbrechen</button><button class="btn primary" data-a="save">Speichern</button></footer>`;
}

function offHtml(d) {
  const ns = Object.keys(d.off || {}).filter((k) => d.off[k]).map(Number).sort((a, b) => a - b);
  if (!d.id || !ns.length) return '';
  return `<div class="field">Ausgelassene Termine${ns.map((n) => `<div class="offrow"><span>${WDL[wdOf(n)]}, ${dayNum(n)}. ${monName(n)} ${dateOf(n).getUTCFullYear()}</span><button class="link" data-a="unoff" data-n="${n}">Wiederherstellen</button></div>`).join('')}</div>`;
}

function render(keepScroll) {
  const c = document.getElementById('content');
  const top = keepScroll && c ? c.scrollTop : 0;
  applyTheme();
  if (ui.view === 'form' && ui.draft) renderForm();
  else if (ui.view === 'list') renderList();
  else if (ui.view === 'more') renderMore();
  else if (ui.view === 'cal') renderCal();
  else { ui.view = 'today'; renderToday(); }
  const c2 = document.getElementById('content');
  if (c2 && keepScroll) c2.scrollTop = top;
  if (booted) syncHistory();
}

// ---------- Hinweise / Abfragen ----------
function toast(msg, undo) {
  const el = document.getElementById('toast');
  undoSnap = undo ? JSON.stringify(st) : null;
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button data-a="undo">Rückgängig</button>' : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; undoSnap = null; }, 4500);
}
function sheet(html) {
  const el = document.getElementById('sheet');
  if (!html) { el.hidden = true; el.innerHTML = ''; syncHistory(); return; }
  el.innerHTML = `<div class="sheet">${html}</div>`;
  el.hidden = false;
  syncHistory();
}

function postpone(r, n, restart) {
  const snapBefore = JSON.stringify(st);
  r.skips = r.skips || {}; r.extra = r.extra || {};
  delete r.skips[n + 1];
  if (r.off) delete r.off[n + 1];
  if (r.rep === 'once') { delete r.extra[n]; r.start = n + 1; }
  else {
    r.extra[n + 1] = typeof r.extra[n] === 'number' ? r.extra[n] : n;
    delete r.extra[n];
    r.skips[n] = true;
    if (restart) r.anchors = (r.anchors || []).filter((x) => x <= n).concat([n + 1]);
  }
  save();
  render(true);
  const to = n + 1 === today ? 'heute' : n === today ? 'morgen' : fmtShort(n + 1);
  toast(restart ? 'Verschoben, neuer Rhythmus ab ' + to : 'Auf ' + to + ' verschoben', true);
  undoSnap = snapBefore;
}
function askPostpone(r, n) {
  const to = n + 1 === today ? 'heute' : n === today ? 'morgen' : fmtShort(n + 1);
  if (r.rep === 'days' && r.n > 1) {
    sheet(`<h2>${esc(r.name)} auf ${to} verschieben</h2><p>Soll der ${r.n}-Tage-Rhythmus ab ${to} neu starten?</p>
<button class="btn primary" data-a="pp" data-id="${r.id}" data-n="${n}" data-v="1">Ja, Rhythmus ab ${to}</button>
<button class="btn" data-a="pp" data-id="${r.id}" data-n="${n}" data-v="0">Nein, nur diesmal verschieben</button>
<button class="btn" data-a="closeSheet" style="border:0">Abbrechen</button>`);
  } else postpone(r, n, false);
}

// ---------- Aktionen ----------
function newDraft() {
  return { id: null, name: '', time: '', start: Math.max(ui.view === 'cal' ? ui.csel : ui.sel, today), rep: 'days', n: 2, wd: days7(), rem: true, pre: 0, paused: false, off: {}, skips: {}, extra: {}, anchors: [], subs: [] };
}
const showErr = () => setTimeout(() => { const e = document.querySelector('.err'); if (e) e.scrollIntoView({ block: 'center' }); }, 0);
const goTo = (n) => { ui.sel = n; ui.ws = n - wdOf(n); ui.view = 'today'; };

const actions = {
  goToday: () => { goTo(today); },
  goList: () => { ui.view = 'list'; },
  add: () => { ui.back = ui.view === 'form' ? 'today' : ui.view; ui.draft = newDraft(); ui.err = ''; ui.confirmDel = false; ui.view = 'form'; },
  pick: (el) => { goTo(+el.dataset.n); },
  prevWeek: () => { ui.ws -= 7; ui.sel = ui.ws <= today && today < ui.ws + 7 ? today : ui.ws; },
  nextWeek: () => { ui.ws += 7; ui.sel = ui.ws <= today && today < ui.ws + 7 ? today : ui.ws; },
  theme: () => { st.theme = isDark() ? 'light' : 'dark'; save(); },
  setTheme: (el) => { st.theme = el.dataset.v; save(); },
  toggle: (el) => { const n = el.dataset.n ? +el.dataset.n : ui.sel; const r = findR(el.dataset.id); const t = taskOf(r, n); setDone(r, n, !t.isDone); return 'keep'; },
  goCal: () => { if (ui.view !== 'cal') setCal(ui.view === 'today' ? ui.sel : today); ui.view = 'cal'; },
  goMore: () => { ui.view = 'more'; ui.sub = null; },
  openSub: (el) => { ui.sub = el.dataset.v; if (ui.sub === 'about') ui.upd = null; window.scrollTo(0, 0); },
  backSub: () => { ui.sub = null; },
  setSoonM: (el) => { st.soonMode = el.dataset.v; save(); },
  setSilent: (el) => { st.pushSilent = el.dataset.v === '1'; save(); if (st.push) writePushConfig(); },
  reloadApp: () => { location.reload(); return 'done'; },
  drawerToggle: () => { st.soonOpen = !st.soonOpen; save(); return 'keep'; },
  soonMode: () => {
    const cur = st.soonMode || 'next';
    sheet(`<h2>„Demnächst“ zeigt</h2>
<button class="btn ${cur === 'next' ? 'primary' : ''}" data-a="setSoon" data-v="next">Nächste Termine (morgen und übermorgen)</button>
<button class="btn ${cur === 'important' ? 'primary' : ''}" data-a="setSoon" data-v="important">Wichtige Termine (die nächsten 3)</button>
<button class="btn" data-a="closeSheet" style="border:0">Schließen</button>`);
    return 'done';
  },
  setSoon: (el) => { st.soonMode = el.dataset.v; st.soonOpen = true; save(); sheet(null); },
  calPick: (el) => { ui.csel = +el.dataset.n; const d = dateOf(ui.csel); if (d.getUTCMonth() !== ui.cm) { ui.cm = d.getUTCMonth(); ui.cy = d.getUTCFullYear(); } return 'keep'; },
  calToday: () => { setCal(today); },
  prevMonth: () => { shiftMonth(-1); },
  nextMonth: () => { shiftMonth(1); },
  sub: (el) => { const D = doneOf(ui.sel); const k = el.dataset.id + ':' + el.dataset.sub; D[k] = !D[k]; save(); return 'keep'; },
  expand: (el) => { const k = ui.sel + '-' + el.dataset.id; ui.open[k] = !ui.open[k]; return 'keep'; },
  rem: (el) => { const r = findR(el.dataset.id); r.rem = !r.rem; save(); return 'keep'; },
  edit: (el) => { ui.back = ui.view; ui.draft = JSON.parse(JSON.stringify(findR(el.dataset.id))); ui.err = ''; ui.confirmDel = false; ui.view = 'form'; },
  cancel: () => { ui.view = ui.back; ui.draft = null; },
  rep: (el) => { ui.draft.rep = el.dataset.v; if (el.dataset.v === 'week' || el.dataset.v === 'weeks') { if (!ui.draft.wd.some(Boolean)) ui.draft.wd[wdOf(ui.draft.start)] = true; } return 'keep'; },
  wd: (el) => { const i = +el.dataset.i; ui.draft.wd[i] = !ui.draft.wd[i]; ui.err = ''; return 'keep'; },
  subadd: () => { ui.draft.subs.push({ id: uid(), label: '', only: days7(), hl: false }); setTimeout(() => { const ins = document.querySelectorAll('[data-f=sublabel]'); if (ins.length) ins[ins.length - 1].focus(); }, 0); return 'keep'; },
  subdel: (el) => { ui.draft.subs.splice(+el.dataset.j, 1); return 'keep'; },
  subhl: (el) => { const s = ui.draft.subs[+el.dataset.j]; s.hl = !s.hl; return 'keep'; },
  subonly: (el) => { const s = ui.draft.subs[+el.dataset.j]; const i = +el.dataset.i; s.only[i] = !s.only[i]; return 'keep'; },
  askDel: () => {
    sheet(`<h2>„${esc(ui.draft.name || 'Routine')}“ löschen?</h2><p>Die Routine verschwindet aus allen Tagen. Das lässt sich nicht rückgängig machen.</p>
<div class="btnrow"><button class="btn" data-a="closeSheet">Behalten</button><button class="btn danger" data-a="doDel">Löschen</button></div>`);
    return 'done';
  },
  doDel: () => { sheet(null); st.routines = st.routines.filter((r) => r.id !== ui.draft.id); save(); ui.view = ui.back === 'form' ? 'list' : ui.back; ui.draft = null; toast('Routine gelöscht'); },
  save: () => {
    const d = ui.draft = withRhythm(ui.draft);
    d.name = d.name.trim();
    if (!d.name) { ui.err = 'name'; showErr(); return 'keep'; }
    if ((d.rep === 'week' || d.rep === 'weeks') && !d.wd.some(Boolean)) { ui.err = 'wd'; showErr(); return 'keep'; }
    d.subs = d.subs.filter((s) => s.label.trim()).map((s) => Object.assign(s, { label: s.label.trim() }));
    // „Nur an“ auf Tage begrenzen, an denen die Routine läuft. Bleibt keiner übrig, gilt der Schritt an jedem Termin.
    const wdOnly = d.rep === 'week' || d.rep === 'weeks';
    if (d.rep === 'once' || (wdOnly && d.wd.filter(Boolean).length < 2)) d.subs.forEach((s) => { s.only = days7(); });
    else if (wdOnly) d.subs.forEach((s) => { s.only = s.only.map((x, i) => x && d.wd[i]); });
    d.n = Math.max(1, d.n | 0);
    if (d.id) {
      st.routines = st.routines.map((r) => r.id === d.id ? d : r);
      save(); ui.view = ui.back; ui.draft = null; toast('Gespeichert');
    } else {
      d.id = uid();
      st.routines.push(d);
      save(); ui.draft = null;
      let first = d.start; const probe = Object.assign({}, d);
      for (let i = Math.max(d.start, today); i < Math.max(d.start, today) + 800; i++) if (occurs(probe, i)) { first = i; break; }
      goTo(first); toast('Angelegt');
    }
  },
  exportData: () => {
    const name = 'routinen-backup-' + isoOf(today) + '.json';
    const blob = new Blob([JSON.stringify(Object.assign({}, st, { push: undefined, pushId: undefined, pushUrl: undefined }), null, 1)], { type: 'application/json' });
    const file = typeof File === 'function' ? new File([blob], name, { type: 'application/json' }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'Routinen-Backup' }).then(backupDone).catch(() => {});
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      backupDone();
      toast('Backup gespeichert (Downloads)');
    }
    return 'done';
  },
  backupLater: () => { st.backupLater = today + 7; save(); toast('Ich erinnere dich in einer Woche wieder'); return 'keep'; },
  importData: () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      f.text().then((txt) => {
        let data;
        try { data = JSON.parse(txt); } catch (e) { data = null; }
        data = normalize(data);
        if (!data) { toast('Diese Datei ist kein gültiges Backup'); return; }
        pendingImport = data;
        sheet(`<h2>Backup laden?</h2><p>${data.routines.length} Routinen werden geladen. Deine aktuellen Daten auf diesem Handy werden dabei ersetzt.</p>
<div class="btnrow"><button class="btn" data-a="closeSheet">Abbrechen</button><button class="btn primary" data-a="doImport">Laden</button></div>`);
      });
    });
    inp.click();
    return 'done';
  },
  doImport: () => {
    const data = normalize(pendingImport); pendingImport = null; sheet(null);
    if (!data) return;
    // Die Push-Anmeldung gehört zu diesem Handy und kommt nie aus einem Backup
    ['push', 'pushId', 'pushUrl'].forEach((k) => { if (k in st) data[k] = st[k]; else delete data[k]; });
    data.backupAt = today; delete data.backupLater; // die geladene Datei ist das aktuelle Backup
    st = data; save();
    if (st.push) writePushConfig().catch(() => {});
    toast('Backup geladen');
  },
  missDone: (el) => {
    const r = findR(el.dataset.id), snap = JSON.stringify(st);
    setDone(r, today - 1, true); render(true);
    toast(r.name + ' für gestern abgehakt', true); undoSnap = snap;
    return 'done';
  },
  missMove: (el) => { askPostpone(findR(el.dataset.id), today - 1); return 'done'; },
  skipOne: (el) => {
    const r = findR(el.dataset.id), n = el.dataset.n ? +el.dataset.n : ui.sel;
    const snap = JSON.stringify(st);
    r.off = r.off || {}; r.off[n] = true;
    delete ui.open[n + '-' + r.id];
    save(); render(true);
    toast(r.name + ' am ' + fmtShort(n) + ' ausgelassen', true);
    undoSnap = snap;
    return 'done';
  },
  unoff: (el) => { delete ui.draft.off[el.dataset.n]; return 'keep'; },
  pre: (el) => { ui.draft.pre = +el.dataset.v; return 'keep'; },
  pushTest: () => {
    fetch(st.pushUrl + '/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: st.pushId }) })
      .then((r) => toast(r.ok ? 'Test gesendet' : 'Test fehlgeschlagen')).catch(() => toast('Push-Dienst nicht erreichbar'));
    return 'done';
  },
  undo: () => { if (undoSnap) { st = JSON.parse(undoSnap); save(); undoSnap = null; } document.getElementById('toast').hidden = true; return 'keep'; },
  pp: (el) => { sheet(null); postpone(findR(el.dataset.id), +el.dataset.n, el.dataset.v === '1'); return 'done'; },
  closeSheet: () => { sheet(null); return 'done'; }
};

let suppressClick = false;
document.addEventListener('click', (e) => {
  if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); return; }
  const el = e.target.closest('[data-a]');
  if (!el) { if (e.target.id === 'sheet') sheet(null); return; }
  const fn = actions[el.dataset.a];
  if (!fn) return;
  const res = fn(el);
  if (res === 'done') return;
  render(res === 'keep');
}, true);

// Formular-Eingaben ohne Neuzeichnen (Fokus bleibt erhalten)
document.addEventListener('input', (e) => {
  const f = e.target.dataset && e.target.dataset.f;
  if (!f || !ui.draft) return;
  const d = ui.draft, v = e.target.value;
  if (f === 'name') { d.name = v; if (ui.err === 'name' && v.trim()) { ui.err = ''; } }
  else if (f === 'time') d.time = v;
  else if (f === 'start') { const n = fromIso(v); if (n != null) d.start = n; }
  else if (f === 'n') { const n = parseInt(v, 10); if (n > 0) d.n = n; }
  else if (f === 'sublabel') d.subs[+e.target.dataset.j].label = v;
  const p = document.getElementById('preview');
  if (p) p.textContent = previewText(d);
});
document.addEventListener('change', (e) => {
  const f = e.target.dataset && e.target.dataset.f;
  if (f === 'pushMain') { if (e.target.checked) enablePush(); else disablePush(); return; }
  if (!f || !ui.draft) return;
  if (f === 'rem') { ui.draft.rem = e.target.checked; render(true); }
  if (f === 'time') render(true);
  if (f === 'imp') ui.draft.imp = e.target.checked;
  if (f === 'paused') { ui.draft.paused = e.target.checked; render(true); }
});

// ---------- Wischen: Aufgabe rechts = erledigt, links = morgen; Tagesleiste = Woche wechseln ----------
let sw = null;
document.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card[data-swipe]');
  const strip = e.target.closest('#strip') || e.target.closest('#calgrid');
  if (!card && !strip) return;
  // Bildschirmränder frei lassen für die Zurück-Geste von Android
  const edge = 28;
  if (e.clientX < edge || e.clientX > window.innerWidth - edge) return;
  sw = { card, strip, x: e.clientX, y: e.clientY, dx: 0, on: false, id: e.pointerId };
});
document.addEventListener('pointermove', (e) => {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.on) {
    if (Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy) * 1.6) { sw.on = true; sw.x = e.clientX; }
    else if (Math.abs(dy) > 14) { sw = null; return; }
    else return;
  }
  sw.dx = dx;
  if (sw.card) {
    sw.card.classList.remove('anim');
    sw.card.style.transform = `translateX(${dx}px)`;
    const bg = sw.card.previousElementSibling;
    bg.className = 'swipe-bg ' + (dx > 0 ? 'right' : 'left');
  }
});
function endSwipe() {
  if (!sw) return;
  const s = sw; sw = null;
  if (!s.on) return;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 350);
  if (s.strip) {
    if (Math.abs(s.dx) > 50) {
      if (s.strip.id === 'calgrid') actions[s.dx < 0 ? 'nextMonth' : 'prevMonth'](); else actions[s.dx < 0 ? 'nextWeek' : 'prevWeek']();
      render();
    }
    return;
  }
  const r = findR(s.card.dataset.swipe);
  const W = s.card.offsetWidth;
  const need = Math.max(110, W * 0.35);
  s.card.classList.add('anim');
  if (s.dx > need) {
    s.card.style.transform = `translateX(${W}px)`;
    setTimeout(() => { setDone(r, ui.sel, true); render(true); toast(r.name + ' erledigt', false); }, 180);
  } else if (s.dx < -need) {
    s.card.style.transform = `translateX(${-W}px)`;
    setTimeout(() => { render(true); askPostpone(r, ui.sel); }, 180);
  } else s.card.style.transform = '';
}
document.addEventListener('pointerup', endSwipe);

// Demnächst-Leiste: nach oben wischen = öffnen, nach unten = schließen
let dg = null;
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('#dhead');
  const body = e.target.closest('.drawer.open .dbody');
  if (h || (body && body.scrollTop <= 0)) dg = { y: e.clientY, x: e.clientX, id: e.pointerId, head: !!h };
});
document.addEventListener('pointerup', (e) => {
  if (!dg || e.pointerId !== dg.id) return;
  const dy = e.clientY - dg.y, dx = e.clientX - dg.x, head = dg.head;
  dg = null;
  if (Math.abs(dy) < 30 || Math.abs(dy) < Math.abs(dx) * 1.5) return;
  const want = dy < 0;
  if (!head && want) return; // im Inhalt nur nach unten schließen
  if (!!st.soonOpen !== want) {
    st.soonOpen = want; save();
    suppressClick = true; setTimeout(() => { suppressClick = false; }, 350);
    render(true);
  }
});
document.addEventListener('pointercancel', () => { dg = null; });
document.addEventListener('pointercancel', () => { if (sw && sw.card) { sw.card.classList.add('anim'); sw.card.style.transform = ''; } sw = null; });

// ---------- Push-Erinnerungen ----------
function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
const u8 = (b64) => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
function pushItems() {
  // Gerade Fälliges 2 Minuten lang mitschicken: sonst ginge es verloren, wenn die App genau zur Uhrzeit geöffnet wird
  const items = [], now = Date.now() - 2 * 60000;
  for (let n = today; n < today + 28; n++) {
    st.routines.forEach((r) => {
      if (!r.rem || !r.time || !occurs(r, n)) return;
      const t = taskOf(r, n);
      if (t.isDone) return;
      const [h, mi] = r.time.split(':').map(Number);
      const d = dateOf(n);
      const at = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, mi).getTime();
      if (at <= now) return;
      const hl = t.subs.filter((s) => s.hl).map((s) => s.label);
      const body = t.subs.length ? (hl.length ? 'Heute mit ' + hl.join(', ') + ' · ' : '') + t.subs.map((s) => s.label).join(' · ') : (r.pre ? 'Um ' + r.time + ' Uhr' : 'Jetzt fällig');
      items.push({ t: at, title: (r.pre ? 'Jetzt: ' : '') + r.name, body, tag: r.id + '-' + n });
      if (r.pre > 0 && at - r.pre * 60000 > now) items.push({ t: at - r.pre * 60000, title: 'In ' + r.pre + ' Min.: ' + r.name, body: 'Um ' + r.time + ' Uhr' + (t.subs.length ? ' · ' + t.subs.map((s) => s.label).join(' · ') : ''), tag: r.id + '-' + n + '-pre' });
    });
  }
  return items.sort((a, b) => a.t - b.t).slice(0, 300); // mehr nimmt der Push-Dienst nicht an
}
// Häkchen übernehmen, die über „Erledigt“ in einer Benachrichtigung gesetzt wurden (sw.js legt sie unter tick/<Routine>-<Tag> ab)
async function applyTicks() {
  try {
    const c = await caches.open('routinen-config');
    let changed = false;
    for (const req of await c.keys()) {
      const m = /\/tick\/([\w-]+)-(\d+)$/.exec(new URL(req.url).pathname);
      if (!m) continue;
      const r = findR(m[1]);
      if (r && occurs(r, +m[2])) { setDone(r, +m[2], true); changed = true; }
      await c.delete(req);
    }
    if (changed && ui.view !== 'form') render(true);
  } catch (e) {}
}
function schedulePushSync() { if (!st || !st.push) return; clearTimeout(pushTimer); pushTimer = setTimeout(syncPush, 1500); }
async function subscribePush(reg) {
  const { key } = await (await fetch(st.pushUrl + '/vapid')).json();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) });
}
// Meldet die nächsten Termine an den Push-Dienst. Ergebnis: hat es geklappt?
async function syncPush() {
  clearTimeout(pushTimer); pushTimer = null;
  if (!st.push || !st.pushUrl || !pushSupported()) return false;
  await applyTicks();
  const items = pushItems();
  try {
    // Kopie auf dem Handy: So kennt die Benachrichtigung ihren Text auch ohne Netz
    const store = caches.open('routinen-config').then((c) => c.put('items', new Response(JSON.stringify(items)))).catch(() => {});
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub && Notification.permission === 'granted') sub = await subscribePush(reg);
    if (!sub) return false;
    const body = JSON.stringify({ id: st.pushId, sub: { endpoint: sub.endpoint }, items });
    // keepalive: läuft weiter, wenn die App gerade geschlossen wird (Browser erlauben das nur bis 64 KB)
    const res = await fetch(st.pushUrl + '/schedule', { method: 'POST', keepalive: new Blob([body]).size < 60000, headers: { 'Content-Type': 'application/json' }, body });
    await store;
    return res.ok;
  } catch (e) { return false; /* offline: beim nächsten Öffnen erneut */ }
}
async function writePushConfig() {
  const c = await caches.open('routinen-config');
  await c.put('config', new Response(JSON.stringify({ url: st.pushUrl, id: st.pushId, silent: !!st.pushSilent }), { headers: { 'Content-Type': 'application/json' } }));
}
async function enablePush() {
  const url = st.pushUrl || PUSH_DEFAULT;
  st.pushUrl = url; save();
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Benachrichtigungen wurden nicht erlaubt'); render(true); return; }
    const reg = await navigator.serviceWorker.ready;
    if (!await reg.pushManager.getSubscription()) await subscribePush(reg);
    st.pushId = st.pushId || (uid() + uid() + uid());
    st.push = true; save();
    await writePushConfig();
    if (!await syncPush()) throw new Error('schedule');
    const res = await fetch(url + '/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: st.pushId }) });
    if (!res.ok) throw new Error('test');
    toast('Erinnerungen aktiv');
  } catch (e) {
    st.push = false; save();
    toast('Hat nicht geklappt: Push-Dienst prüfen');
  }
  render(true);
}
async function disablePush() {
  st.push = false; save();
  try { // zuerst am Handy abmelden, das klappt auch ohne Netz
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch (e) {}
  try {
    await fetch(st.pushUrl + '/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: st.pushId, sub: { endpoint: 'https://none.invalid' }, items: [] }) });
  } catch (e) {}
  render(true); toast('Erinnerungen ausgeschaltet');
}

// ---------- Tageswechsel, während die App offen ist ----------
function checkDay() {
  const t = todayN();
  if (t !== today) { const wasToday = ui.sel === today; today = t; if (wasToday && ui.view === 'today') goTo(t); render(true); }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { checkDay(); applyTicks(); schedulePushSync(); }
  else if (pushTimer) syncPush(); // App wird verlassen: offene Änderungen sofort melden
});
window.addEventListener('online', schedulePushSync);
// Änderungen aus einem zweiten offenen Fenster (z. B. Chrome-Tab neben der App) übernehmen
window.addEventListener('storage', (e) => { if (e.key === KEY && e.newValue) { st = load(); undoSnap = null; if (ui.view !== 'form') render(true); } });

// ---------- Zurück-Taste: erst Abfrage/Formular/Unterseite schließen, dann zu Heute, dann App verlassen ----------
// Jede Ebene bekommt einen Verlaufseintrag; history.state.d = Tiefe
let ownBack = false;
const histDepth = () => (history.state && history.state.d) || 0;
function depth() {
  const v = (view) => view === 'today' ? 0 : 1;
  const base = ui.view === 'form' ? v(ui.back) + 1 : v(ui.view) + (ui.view === 'more' && ui.sub ? 1 : 0);
  return base + (document.getElementById('sheet').hidden ? 0 : 1);
}
function syncHistory() {
  if (ownBack) return;
  const want = depth(); let have = histDepth();
  if (have > want) { ownBack = true; history.go(want - have); }
  while (have < want) history.pushState({ d: ++have }, '');
}
window.addEventListener('popstate', () => {
  if (ownBack) { ownBack = false; syncHistory(); return; }
  if (histDepth() >= depth()) return;
  if (!document.getElementById('sheet').hidden) sheet(null);
  else if (ui.view === 'form') { actions.cancel(); render(); }
  else if (ui.view === 'more' && ui.sub) { actions.backSub(); render(); }
  else if (ui.view !== 'today') { ui.view = 'today'; render(); }
});
setInterval(checkDay, 60000);

if (histDepth()) history.replaceState(null, '');
render();
booted = true;
applyTicks();
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', applyTicks);
schedulePushSync();
if (st.push) writePushConfig().catch(() => {});
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
