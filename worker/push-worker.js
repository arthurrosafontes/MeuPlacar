// Cloudflare Worker gratuito para Web Push do MeuPlacar (iOS 16.4+ PWA e Android)
// Zero dependências externas: usa Web Crypto API nativa (VAPID ES256 + RFC 8291 aes128gcm).
// Secrets necessários no Worker:
//   VAPID_PUBLIC_KEY  (base64url, 65 bytes uncompressed P-256)
//   VAPID_PRIVATE_KEY (JWK JSON string da chave privada P-256)
//   VAPID_SUBJECT     (ex.: mailto:arthur.rosa.fontes@gmail.com)
// Binding KV necessário: MP_KV

const ESPN = 'https://site.api.espn.com';
const PAGES_DATA = 'https://arthurrosafontes.github.io/MeuPlacar/data';
const LEAGUE_PATHS = {
  'bra.1': 'soccer/bra.1', 'bra.2': 'soccer/bra.2', 'bra.copa_do_brazil': 'soccer/bra.copa_do_brazil',
  'conmebol.libertadores': 'soccer/conmebol.libertadores', 'conmebol.sudamericana': 'soccer/conmebol.sudamericana',
  'usa.1': 'soccer/usa.1', 'eng.1': 'soccer/eng.1', 'esp.1': 'soccer/esp.1', 'ita.1': 'soccer/ita.1',
  'ger.1': 'soccer/ger.1', 'fra.1': 'soccer/fra.1', 'por.1': 'soccer/por.1', 'uefa.champions': 'soccer/uefa.champions',
  nba: 'basketball/nba', nfl: 'football/nfl',
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...CORS } });

// ---------- Base64url & Byte Helpers ----------
const enc = new TextEncoder();
const b64u = (buf) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (str) => {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob((str + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const concat = (...arrs) => {
  const total = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total); let off = 0;
  for (const a of arrs) { out.set(a, off); off += a.length; }
  return out;
};
async function sha256Hex(str) {
  const h = await crypto.subtle.digest('SHA-256', enc.encode(str));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- VAPID JWT (ES256) ----------
async function vapidHeaders(endpoint, env) {
  const origin = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claim = b64u(enc.encode(JSON.stringify({ aud: origin, exp, sub: env.VAPID_SUBJECT || 'mailto:contato@meuplacar.app' })));
  const unsigned = `${header}.${claim}`;
  const jwk = JSON.parse(env.VAPID_PRIVATE_KEY);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  const jwt = `${unsigned}.${b64u(sig)}`;
  return {
    Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
    'Crypto-Key': `p256ecdsa=${env.VAPID_PUBLIC_KEY}`,
  };
}

// ---------- RFC 8291 Web Push Payload Encryption (aes128gcm) ----------
async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8);
  return new Uint8Array(bits);
}

async function encryptPush(subscription, payloadObj) {
  const clientPub = fromB64u(subscription.keys.p256dh);
  const authSecret = fromB64u(subscription.keys.auth);
  const localKP = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const localPub = new Uint8Array(await crypto.subtle.exportKey('raw', localKP.publicKey));
  const peerKey = await crypto.subtle.importKey('raw', clientPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peerKey }, localKP.privateKey, 256));

  const keyInfo = concat(enc.encode('WebPush: info\0'), clientPub, localPub);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const plaintext = concat(enc.encode(JSON.stringify(payloadObj)), new Uint8Array([2])); // delimiter 0x02
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const header = concat(salt, rs, new Uint8Array([localPub.length]), localPub);
  return concat(header, ciphertext);
}

async function sendWebPush(subscription, payloadObj, env) {
  const body = await encryptPush(subscription, payloadObj);
  const vHeaders = await vapidHeaders(subscription.endpoint, env);
  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      ...vHeaders,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: '300',
    },
    body,
  });
  return res.status;
}

// ---------- Estatísticas resumidas da ESPN ----------
async function fetchStatsSummary(leaguePath, eventId) {
  try {
    const r = await fetch(`${ESPN}/apis/site/v2/sports/${leaguePath}/summary?event=${eventId}`);
    if (!r.ok) return '';
    const d = await r.json();
    const teams = d.boxscore?.teams || [];
    if (teams.length < 2) return '';
    const getStat = (t, names) => {
      const s = (t.statistics || []).find((x) => names.includes(x.name));
      return s?.displayValue;
    };
    const [A, B] = teams;
    const parts = [];
    const posA = getStat(A, ['possessionPct']), posB = getStat(B, ['possessionPct']);
    if (posA && posB) parts.push(`Posse ${posA}%×${posB}%`);
    const shA = getStat(A, ['totalShots', 'shotsSummary']), shB = getStat(B, ['totalShots', 'shotsSummary']);
    const onA = getStat(A, ['shotsOnTarget']), onB = getStat(B, ['shotsOnTarget']);
    if (shA != null && shB != null) parts.push(`Chutes ${shA}${onA != null ? `(${onA})` : ''}×${shB}${onB != null ? `(${onB})` : ''}`);
    const rcA = Number(getStat(A, ['redCards']) || 0), rcB = Number(getStat(B, ['redCards']) || 0);
    if (rcA || rcB) parts.push(`🟥 ${rcA}×${rcB}`);
    return parts.join(' · ');
  } catch { return ''; }
}

// ---------- Checagem periódica (Cron a cada 1 min) ----------
async function runScheduledCheck(env) {
  const list = await env.MP_KV.list({ prefix: 'sub:' });
  if (!list.keys.length) return;

  const subs = [];
  for (const k of list.keys) {
    const raw = await env.MP_KV.get(k.name, 'json');
    if (raw?.subscription?.endpoint && raw?.favs?.length) subs.push({ key: k.name, ...raw });
  }
  if (!subs.length) return;

  // Quais ligas ESPN têm times favoritos cadastrados
  const espnLeaguesNeeded = new Set();
  const esportsNeeded = new Set();
  for (const s of subs) {
    for (const f of s.favs) {
      if (f.src === 'ps') esportsNeeded.add(f.leagueKey);
      else if (LEAGUE_PATHS[f.leagueKey]) espnLeaguesNeeded.add(f.leagueKey);
    }
  }

  // 1) ESPN ao vivo
  for (const lgKey of espnLeaguesNeeded) {
    const path = LEAGUE_PATHS[lgKey];
    let events = [];
    try {
      const r = await fetch(`${ESPN}/apis/site/v2/sports/${path}/scoreboard`);
      if (r.ok) events = (await r.json()).events || [];
    } catch { continue; }

    for (const ev of events) {
      const comp = ev.competitions?.[0]; if (!comp) continue;
      const cs = comp.competitors || [];
      const h = cs.find((c) => c.homeAway === 'home') || cs[0];
      const a = cs.find((c) => c.homeAway === 'away') || cs[1];
      if (!h || !a) continue;
      const hid = String(h.team?.id || ''), aid = String(a.team?.id || '');
      const interested = subs.filter((s) => s.favs.some((f) => f.src !== 'ps' && (f.teamId === hid || f.teamId === aid)));
      if (!interested.length) continue;

      const st = comp.status?.type || {};
      const state = st.state || 'pre';
      const isHT = st.name === 'STATUS_HALFTIME';
      const hs = Number(h.score ?? 0), as = Number(a.score ?? 0);
      const clock = st.shortDetail || comp.status?.displayClock || '';
      const hName = h.team?.shortDisplayName || h.team?.displayName || '?';
      const aName = a.team?.shortDisplayName || a.team?.displayName || '?';

      const stateKey = `st:espn:${ev.id}`;
      const prev = await env.MP_KV.get(stateKey, 'json');
      const curr = { state, isHT, hs, as };
      await env.MP_KV.put(stateKey, JSON.stringify(curr), { expirationTtl: 86400 });
      if (!prev) continue; // primeira observação: apenas registra estado base

      let evType = null, title = '', body = '';
      if (prev.state === 'pre' && state === 'in') {
        evType = 'start';
        title = `⚽ Começou: ${hName} × ${aName}`;
        body = `Partida em andamento · ${clock || '1º tempo'}`;
      } else if (state === 'in' && (hs !== prev.hs || as !== prev.as)) {
        evType = 'goal';
        const scorerTeam = hs > prev.hs ? hName : aName;
        title = `🚨 Placar: ${hName} ${hs} × ${as} ${aName}`;
        body = `Ponto/Gol de ${scorerTeam}${clock ? ` · ${clock}` : ''}`;
      } else if (!prev.isHT && isHT) {
        evType = 'halftime';
        title = `⏸️ Intervalo: ${hName} ${hs} × ${as} ${aName}`;
        body = 'Fim do 1º tempo';
      } else if (prev.state !== 'post' && state === 'post') {
        evType = 'end';
        title = `🏁 Fim de jogo: ${hName} ${hs} × ${as} ${aName}`;
        body = 'Partida encerrada';
      }
      if (!evType) continue;

      let statsLine = '';
      if ((evType === 'halftime' || evType === 'end') && interested.some((s) => s.prefs?.stats)) {
        statsLine = await fetchStatsSummary(path, ev.id);
      }

      for (const s of interested) {
        if (!s.prefs?.[evType]) continue;
        const msgBody = (statsLine && s.prefs?.stats) ? `${body}\n${statsLine}` : body;
        const status = await sendWebPush(s.subscription, { title, body: msgBody, tag: `espn-${ev.id}` }, env).catch(() => 0);
        if (status === 404 || status === 410) await env.MP_KV.delete(s.key);
      }
    }
  }

  // 2) E-sports (CS2 / Valorant via dados do GitHub Pages)
  for (const lgKey of esportsNeeded) {
    let list = [];
    try {
      const r = await fetch(`${PAGES_DATA}/ps/${lgKey}.json?v=${Date.now()}`);
      if (r.ok) list = await r.json();
    } catch { continue; }

    for (const m of list) {
      const ops = m.opponents || [];
      if (ops.length < 2) continue;
      const idA = String(ops[0]?.opponent?.id || ''), idB = String(ops[1]?.opponent?.id || '');
      const interested = subs.filter((s) => s.prefs?.esports && s.favs.some((f) => f.src === 'ps' && (f.teamId === idA || f.teamId === idB)));
      if (!interested.length) continue;

      const sA = (m.results || []).find((x) => String(x.team_id) === idA)?.score ?? 0;
      const sB = (m.results || []).find((x) => String(x.team_id) === idB)?.score ?? 0;
      const stateKey = `st:ps:${m.id}`;
      const prev = await env.MP_KV.get(stateKey, 'json');
      const curr = { status: m.status, sA, sB };
      await env.MP_KV.put(stateKey, JSON.stringify(curr), { expirationTtl: 86400 });
      if (!prev) continue;

      const nA = ops[0]?.opponent?.acronym || ops[0]?.opponent?.name || '?';
      const nB = ops[1]?.opponent?.acronym || ops[1]?.opponent?.name || '?';
      let title = '', body = '';
      if (prev.status !== 'running' && m.status === 'running') {
        title = `🎮 Começou (${lgKey.toUpperCase()}): ${nA} × ${nB}`;
        body = m.league?.name || 'Partida ao vivo';
      } else if (m.status === 'running' && (sA !== prev.sA || sB !== prev.sB)) {
        title = `🗺️ Fim de mapa: ${nA} ${sA} × ${sB} ${nB}`;
        body = `${lgKey.toUpperCase()} · ${m.league?.name || ''}`;
      } else if (prev.status !== 'finished' && m.status === 'finished') {
        title = `🏁 Fim da série: ${nA} ${sA} × ${sB} ${nB}`;
        body = `${lgKey.toUpperCase()} · ${m.league?.name || ''}`;
      } else continue;

      for (const s of interested) {
        const status = await sendWebPush(s.subscription, { title, body, tag: `ps-${m.id}` }, env).catch(() => 0);
        if (status === 404 || status === 410) await env.MP_KV.delete(s.key);
      }
    }
  }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);

    if (url.pathname === '/subscribe' && req.method === 'POST') {
      const data = await req.json();
      if (!data?.subscription?.endpoint) return json({ error: 'subscription inválida' }, 400);
      const id = await sha256Hex(data.subscription.endpoint);
      await env.MP_KV.put(`sub:${id}`, JSON.stringify({
        subscription: data.subscription,
        favs: data.favs || [],
        prefs: data.prefs || {},
        updatedAt: new Date().toISOString(),
      }));
      return json({ ok: true });
    }

    if (url.pathname === '/unsubscribe' && req.method === 'POST') {
      const { endpoint } = await req.json();
      if (endpoint) await env.MP_KV.delete(`sub:${await sha256Hex(endpoint)}`);
      return json({ ok: true });
    }

    if (url.pathname === '/test' && req.method === 'POST') {
      const { subscription } = await req.json();
      if (!subscription?.endpoint) return json({ error: 'subscription inválida' }, 400);
      const status = await sendWebPush(subscription, {
        title: 'MeuPlacar · Notificações ativas!',
        body: 'Tudo certo! Você receberá gols, placares e estatísticas dos seus times favoritos.',
        tag: 'meuplacar-test',
      }, env);
      return json({ ok: status >= 200 && status < 300, status }, status >= 200 && status < 300 ? 200 : 502);
    }

    return json({ ok: true, service: 'MeuPlacar Web Push Worker' });
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runScheduledCheck(env));
  },
};
