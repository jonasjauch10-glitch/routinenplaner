// Routinen – Push-Dienst für Cloudflare Workers (kostenloser Plan reicht).
// Benötigt: KV-Bindung "KV" (nur für die Schlüssel) und Durable-Object-Bindung "DEVICE" auf die Klasse Device (SQLite).
// Schlüssel (VAPID) erzeugt der Dienst beim ersten Aufruf selbst und speichert sie im KV.

const APP_ORIGIN = 'https://jonasjauch10-glitch.github.io';
const CONTACT = 'https://jonasjauch10-glitch.github.io/routinenplaner/';

const cors = {
  'Access-Control-Allow-Origin': APP_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors } });

const pass = async (res) => json(await res.json(), res.status);

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = new TextEncoder();

async function vapid(env) {
  let v = await env.KV.get('vapid', 'json');
  if (!v) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    v = { priv, pub };
    await env.KV.put('vapid', JSON.stringify(v));
  }
  return v;
}

async function sendPush(env, sub) {
  const v = await vapid(env);
  const aud = new URL(sub.endpoint).origin;
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT })));
  const key = await crypto.subtle.importKey('jwk', v.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(header + '.' + payload));
  const jwt = header + '.' + payload + '.' + b64u(sig);
  // Push ohne Inhalt: Die App holt den Text danach selbst ab (/pending).
  return fetch(sub.endpoint, { method: 'POST', headers: { TTL: '3600', Urgency: 'high', Authorization: `vapid t=${jwt}, k=${v.pub}`, 'Content-Length': '0' } });
}

const validId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id);

const device = (env, id) => env.DEVICE.get(env.DEVICE.idFromName(id));
const ask = (env, id, path, body) => device(env, id).fetch('https://device' + path, { method: 'POST', body: JSON.stringify(body || {}) });

const LATE = 30 * 60 * 1000; // so lange wird eine Erinnerung nach einer Störung noch nachgeholt
const same = (x) => (y) => y.t === x.t && y.tag === x.tag;

// Ein Objekt je Handy: Termine und Wecker liegen zusammen, Änderungen gelten sofort, der Wecker klingelt pünktlich.
export class Device {
  constructor(state, env) { this.store = state.storage; this.env = env; }

  async load() { return (await this.store.get('d')) || { endpoint: '', items: [], sent: [], outbox: [] }; }

  // Speichern und Wecker auf den nächsten Termin stellen
  async keep(d, notBefore = 0) {
    await this.store.put('d', d);
    if (d.items.length) await this.store.setAlarm(Math.max(d.items[0].t, notBefore)); else await this.store.deleteAlarm();
  }

  async fetch(req) {
    const path = new URL(req.url).pathname, body = await req.json(), now = Date.now();
    const d = await this.load();
    if (path === '/schedule') {
      if (!body.items.length && body.endpoint.endsWith('.invalid')) { await this.store.deleteAlarm(); await this.store.deleteAll(); return json({ ok: true, count: 0 }); }
      d.endpoint = body.endpoint;
      d.sent = d.sent.filter((x) => now - x.t < 2 * LATE);
      // Die App schickt gerade fällige Termine noch mit; schon verschickte kommen nicht noch einmal
      d.items = body.items.filter((x) => now - x.t < LATE && !d.sent.some(same(x)));
      await this.keep(d);
      return json({ ok: true, count: d.items.length });
    }
    if (path === '/adopt') { // Umzug: nur, wenn die App sich hier noch nicht selbst gemeldet hat
      if (!d.endpoint) { d.endpoint = body.endpoint; d.items = body.items; await this.keep(d); }
      return json({ ok: true });
    }
    if (path === '/pending') {
      const items = d.outbox;
      if (items.length) { d.outbox = []; await this.store.put('d', d); }
      return json({ items });
    }
    if (path === '/test') {
      if (!d.endpoint) return json({ error: 'unknown device' }, 404);
      d.outbox = d.outbox.concat([{ t: now, title: 'Erinnerungen sind aktiv', body: 'So sehen deine Routinen-Erinnerungen aus.', tag: 'test' }]).slice(-10);
      await this.store.put('d', d);
      const res = await sendPush(this.env, { endpoint: d.endpoint });
      return json({ ok: res.ok, status: res.status });
    }
    return json({ error: 'not found' }, 404);
  }

  async alarm() {
    const now = Date.now(), d = await this.load();
    const due = d.items.filter((x) => x.t <= now), fresh = due.filter((x) => now - x.t < LATE);
    d.items = d.items.filter((x) => x.t > now);
    d.sent = d.sent.filter((x) => now - x.t < 2 * LATE).concat(fresh.map(({ t, tag }) => ({ t, tag })));
    d.outbox = d.outbox.filter((x) => !fresh.some(same(x))).concat(fresh).slice(-10);
    await this.keep(d);
    if (!fresh.length) return;
    const status = await sendPush(this.env, { endpoint: d.endpoint }).then((r) => r.status, () => 0);
    if (status === 404 || status === 410) { await this.store.deleteAlarm(); await this.store.deleteAll(); return; }
    if (!status || status === 429 || status >= 500) {
      // Störung beim Push-Dienst: in einer Minute erneut (Stand neu laden, die App kann inzwischen geschrieben haben)
      const cur = await this.load();
      cur.sent = cur.sent.filter((x) => !fresh.some(same(x)));
      cur.items = fresh.concat(cur.items.filter((x) => !fresh.some(same(x))));
      await this.keep(cur, now + 60000);
    }
  }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const url = new URL(req.url);
    try {
      if (url.pathname === '/vapid') return json({ key: (await vapid(env)).pub });

      if (url.pathname === '/schedule' && req.method === 'POST') {
        const body = await req.json();
        if (!validId(body.id) || !body.sub || typeof body.sub.endpoint !== 'string' || !/^https:\/\//.test(body.sub.endpoint)) return json({ error: 'bad request' }, 400);
        const items = (Array.isArray(body.items) ? body.items : [])
          .filter((x) => x && typeof x.t === 'number' && typeof x.title === 'string')
          .map((x) => ({ t: x.t, title: x.title.slice(0, 80), body: String(x.body || '').slice(0, 160), tag: String(x.tag || '').slice(0, 80) }))
          .sort((a, b) => a.t - b.t).slice(0, 300);
        return pass(await ask(env, body.id, '/schedule', { endpoint: body.sub.endpoint, items }));
      }

      if (url.pathname === '/pending') {
        const id = url.searchParams.get('id');
        return validId(id) ? pass(await ask(env, id, '/pending')) : json({ error: 'bad request' }, 400);
      }

      if (url.pathname === '/test' && req.method === 'POST') {
        const body = await req.json();
        return validId(body.id) ? pass(await ask(env, body.id, '/test')) : json({ error: 'bad request' }, 400);
      }

      return json({ name: 'routinen-push', ok: true });
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  },

  // Einmaliger Umzug: übernimmt Termine aus dem alten Speicher (KV) in die Geräte-Objekte. Danach gibt es nichts mehr zu tun.
  async scheduled(event, env) {
    for (const { name } of (await env.KV.list({ prefix: 'dev:' })).keys) {
      const old = await env.KV.get(name, 'json');
      if (old && old.sub && old.items) {
        const res = await ask(env, name.slice(4), '/adopt', { endpoint: old.sub.endpoint, items: old.items });
        if (!res.ok) continue; // nächster Lauf versucht es erneut
      }
      await env.KV.delete(name);
    }
    if (await env.KV.get('devices')) await env.KV.delete('devices');
  }
};
