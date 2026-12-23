// Routinen – Push-Dienst für Cloudflare Workers (kostenloser Plan reicht).
// Benötigt: KV-Bindung mit dem Namen "KV" und einen Cron-Trigger "* * * * *".
// Schlüssel (VAPID) erzeugt der Dienst beim ersten Aufruf selbst und speichert sie im KV.

const APP_ORIGIN = 'https://jonasjauch10-glitch.github.io';
const CONTACT = 'https://jonasjauch10-glitch.github.io/routinenplaner/';

const cors = {
  'Access-Control-Allow-Origin': APP_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors } });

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

async function index(env) { return (await env.KV.get('devices', 'json')) || []; }

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const url = new URL(req.url);
    try {
      if (url.pathname === '/vapid') return json({ key: (await vapid(env)).pub });

      if (url.pathname === '/schedule' && req.method === 'POST') {
        const body = await req.json();
        if (!validId(body.id) || !body.sub || typeof body.sub.endpoint !== 'string' || !/^https:\/\//.test(body.sub.endpoint)) return json({ error: 'bad request' }, 400);
        const items = (Array.isArray(body.items) ? body.items : []).slice(0, 300)
          .filter((x) => typeof x.t === 'number' && typeof x.title === 'string')
          .map((x) => ({ t: x.t, title: x.title.slice(0, 80), body: String(x.body || '').slice(0, 160), tag: String(x.tag || '').slice(0, 80) }))
          .sort((a, b) => a.t - b.t);
        const old = (await env.KV.get('dev:' + body.id, 'json')) || {};
        await env.KV.put('dev:' + body.id, JSON.stringify({ sub: { endpoint: body.sub.endpoint }, items, outbox: old.outbox || [], seen: Date.now() }));
        const ids = await index(env);
        if (!ids.includes(body.id)) { ids.push(body.id); await env.KV.put('devices', JSON.stringify(ids.slice(-20))); }
        return json({ ok: true, count: items.length });
      }

      if (url.pathname === '/pending') {
        const id = url.searchParams.get('id');
        if (!validId(id)) return json({ error: 'bad request' }, 400);
        const dev = await env.KV.get('dev:' + id, 'json');
        if (!dev) return json({ items: [] });
        const out = dev.outbox || [];
        if (out.length) { dev.outbox = []; await env.KV.put('dev:' + id, JSON.stringify(dev)); }
        return json({ items: out });
      }

      if (url.pathname === '/test' && req.method === 'POST') {
        const body = await req.json();
        if (!validId(body.id)) return json({ error: 'bad request' }, 400);
        const dev = await env.KV.get('dev:' + body.id, 'json');
        if (!dev) return json({ error: 'unknown device' }, 404);
        dev.outbox = (dev.outbox || []).concat([{ t: Date.now(), title: 'Erinnerungen sind aktiv', body: 'So sehen deine Routinen-Erinnerungen aus.', tag: 'test' }]);
        await env.KV.put('dev:' + body.id, JSON.stringify(dev));
        const res = await sendPush(env, dev.sub);
        return json({ ok: res.ok, status: res.status });
      }

      return json({ name: 'routinen-push', ok: true });
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  },

  // Läuft jede Minute: schickt fällige Erinnerungen
  async scheduled(event, env) {
    const now = Date.now();
    const gone = [];
    for (const id of await index(env)) {
      try { // ein Fehler bei einem Gerät darf die anderen nicht aufhalten
        const dev = await env.KV.get('dev:' + id, 'json');
        if (!dev || !dev.items || !dev.items.length || dev.items[0].t > now) continue;
        const due = dev.items.filter((x) => x.t <= now);
        const fresh = due.filter((x) => now - x.t < 30 * 60 * 1000); // ältere als 30 Min. verfallen
        const known = (dev.outbox || []).filter((x) => !fresh.some((y) => y.tag === x.tag && y.t === x.t));
        const next = { ...dev, items: dev.items.filter((x) => x.t > now), outbox: known.concat(fresh).slice(-10) };
        await env.KV.put('dev:' + id, JSON.stringify(next));
        if (!fresh.length) continue;
        const status = await sendPush(env, dev.sub).then((r) => r.status, () => 0);
        if (status === 404 || status === 410) { await env.KV.delete('dev:' + id); gone.push(id); }
        // Störung beim Push-Dienst: wieder einreihen, der nächste Lauf versucht es erneut
        else if (!status || status === 429 || status >= 500) await env.KV.put('dev:' + id, JSON.stringify({ ...next, items: fresh.concat(next.items) }));
      } catch (e) { console.error('Gerät übersprungen:', String(e && e.message || e)); }
    }
    if (gone.length) await env.KV.put('devices', JSON.stringify((await index(env)).filter((x) => !gone.includes(x))));
  }
};
