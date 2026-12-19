// 画像選択CAPTCHA — Cloudflare Workers版
// 問題・使用済みトークン・レート制限は Durable Object (CaptchaState) に持たせる。
import { DurableObject } from 'cloudflare:workers';
import config from '../config.json';
import { IMAGES } from './images.js';

const GRID = 9, CHALLENGE_TTL = 120e3, TOKEN_TTL = 300e3, MIN_SOLVE_MS = 800;
const enc = new TextEncoder(), dec = new TextDecoder();

// ---- 乱数・エンコード ----
function randInt(n) {
  const lim = Math.floor(0x100000000 / n) * n, b = new Uint32Array(1);
  do { crypto.getRandomValues(b); } while (b[0] >= lim);
  return b[0] % n;
}
function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, '0')).join('');
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

// ---- トークン（HMAC署名・5分・1回限り） ----
const hmacKey = (secret, usage) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usage);
async function issueToken(env) {
  const payload = b64u(enc.encode(JSON.stringify({ n: hex(12), e: Date.now() + TOKEN_TTL })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env.CAPTCHA_SECRET, ['sign']), enc.encode(payload));
  return payload + '.' + b64u(new Uint8Array(sig));
}
async function checkToken(env, tok) {
  if (typeof tok !== 'string') return null;
  const parts = tok.split('.');
  if (parts.length !== 2) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env.CAPTCHA_SECRET, ['verify']), unb64u(parts[1]), enc.encode(parts[0]));
    if (!ok) return null;
    const d = JSON.parse(dec.decode(unb64u(parts[0])));
    return d && Date.now() <= d.e ? d : null;
  } catch (e) { return null; }
}
async function consumeToken(env, tok) {
  const d = await checkToken(env, tok);
  return d ? getState(env).useToken(d.n, d.e) : false;
}

const getState = env => env.STATE.get(env.STATE.idFromName('global'));

// ---- Durable Object ----
export class CaptchaState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ch = new Map();   // ip -> 発行時刻の配列（メモリ上。再起動で消えても支障なし）
    this.fails = new Map(); // ip -> 失敗時刻の配列
  }
  _recent(map, ip, ms) {
    let a = map.get(ip);
    if (!a) { a = []; map.set(ip, a); }
    const t = Date.now();
    while (a.length && t - a[0] > ms) a.shift();
    return a;
  }
  _limited(ip) { return this._recent(this.ch, ip, 60e3).length >= 60 || this._recent(this.fails, ip, 600e3).length >= 8; }
  async _arm() { if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now() + 60e3); }

  async create(ip, id, rec) {
    if (this._limited(ip)) return { limited: true };
    this._recent(this.ch, ip, 60e3).push(Date.now());
    await this.ctx.storage.put('c:' + id, rec);
    await this._arm();
    return { ok: true };
  }
  async peek(id) {
    const r = await this.ctx.storage.get('c:' + id);
    return r && Date.now() <= r.exp ? r : null;
  }
  // 取り出すと同時に削除（問題は1回きり）
  async take(ip, id) {
    if (this._limited(ip)) return { limited: true };
    const r = await this.ctx.storage.get('c:' + id);
    if (r) await this.ctx.storage.delete('c:' + id);
    return { rec: r && Date.now() <= r.exp ? r : null };
  }
  async failed(ip) { this._recent(this.fails, ip, 600e3).push(Date.now()); }
  async useToken(nonce, exp) {
    const k = 't:' + nonce;
    if ((await this.ctx.storage.get(k)) !== undefined) return false;
    await this.ctx.storage.put(k, exp);
    await this._arm();
    return true;
  }
  async alarm() {
    const t = Date.now();
    let left = 0;
    for (const p of ['c:', 't:']) {
      for (const [k, v] of await this.ctx.storage.list({ prefix: p })) {
        if (t > (p === 'c:' ? v.exp : v)) await this.ctx.storage.delete(k); else left++;
      }
    }
    if (left) await this.ctx.storage.setAlarm(t + 60e3);
  }
}

// ---- 問題の作成 ----
function makeChallenge() {
  const q = config.questions[randInt(config.questions.length)];
  const pos = config.images.filter(x => x.g === q.pos);
  const neg = config.images.filter(x => q.neg.includes(x.g));
  const nPos = Math.min(pos.length, 2 + randInt(3));
  const bad = shuffle(neg).slice(0, GRID - nPos);
  const good = shuffle(pos).slice(0, GRID - bad.length);
  const tiles = shuffle(good.concat(bad));
  const answer = [];
  tiles.forEach((t, i) => { if (t.g === q.pos) answer.push(i); });
  return {
    id: hex(16),
    prompt: '「' + q.text + '」の画像をすべて選んでください',
    rec: { tiles: tiles.map(t => t.file), answer, exp: Date.now() + CHALLENGE_TTL, t0: Date.now() }
  };
}

// ---- HTTP ----
const json = (obj, code = 200) => new Response(JSON.stringify(obj), {
  status: code,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
async function readBody(req) {
  const text = await req.text();
  if (text.length > 10e3) throw new Error('too big');
  if ((req.headers.get('content-type') || '').includes('json')) return text ? JSON.parse(text) : {};
  return Object.fromEntries(new URLSearchParams(text));
}
function safeEqual(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  if (x.length !== y.length) return false;
  let r = 0;
  for (let i = 0; i < x.length; i++) r |= x[i] ^ y[i];
  return r === 0;
}

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname;
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const needsSecret = p.startsWith('/captcha/') || p === '/submit';
  if (needsSecret && req.method !== 'GET' && !env.CAPTCHA_SECRET) return json({ error: 'CAPTCHA_SECRET is not set' }, 500);
  const st = getState(env);

  if (req.method === 'GET' && p === '/captcha/challenge') {
    const c = makeChallenge();
    const r = await st.create(ip, c.id, c.rec);
    if (r.limited) return json({ error: 'rate_limited' }, 429);
    return json({ id: c.id, prompt: c.prompt, count: c.rec.tiles.length });
  }

  let m = /^\/captcha\/img\/([0-9a-f]{32})\/(\d)$/.exec(p);
  if (req.method === 'GET' && m) {
    const rec = await st.peek(m[1]);
    const file = rec && rec.tiles[+m[2]];
    if (!file || !IMAGES[file]) return new Response(null, { status: 404 });
    return new Response(IMAGES[file], { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }

  if (req.method === 'POST' && p === '/captcha/verify') {
    let body;
    try { body = await readBody(req); } catch (e) { return json({ ok: false }, 400); }
    if (typeof body.id !== 'string' || !/^[0-9a-f]{32}$/.test(body.id)) return json({ ok: false, error: 'expired' });
    const r = await st.take(ip, body.id);
    if (r.limited) return json({ error: 'rate_limited' }, 429);
    if (!r.rec) return json({ ok: false, error: 'expired' });
    const c = r.rec;
    const sel = Array.isArray(body.selected) ? body.selected : [];
    const valid = sel.every(i => Number.isInteger(i) && i >= 0 && i < c.tiles.length);
    const set = new Set(sel);
    const right = valid && set.size === c.answer.length && c.answer.every(i => set.has(i));
    if (!right || Date.now() - c.t0 < MIN_SOLVE_MS) { await st.failed(ip); return json({ ok: false }); }
    return json({ ok: true, token: await issueToken(env), ttl: TOKEN_TTL / 1000 });
  }

  // 別サーバーのフォーム処理から呼ぶ検証API（reCAPTCHAのsiteverify相当）
  if (req.method === 'POST' && p === '/captcha/siteverify') {
    if (!env.CAPTCHA_SITE_SECRET) return json({ success: false, error: 'siteverify_disabled' }, 503);
    let body;
    try { body = await readBody(req); } catch (e) { return json({ success: false }, 400); }
    if (!safeEqual(body.secret || '', env.CAPTCHA_SITE_SECRET)) return json({ success: false }, 403);
    return json({ success: await consumeToken(env, body.token) });
  }

  // デモ用フォームの送信先
  if (req.method === 'POST' && p === '/submit') {
    let body;
    try { body = await readBody(req); } catch (e) { return json({ ok: false }, 400); }
    if (!(await consumeToken(env, body.captcha_token))) return json({ ok: false, error: 'captcha_failed' }, 403);
    return json({ ok: true, message: '送信を受け付けました: ' + String(body.message || '').slice(0, 200) });
  }

  // テスト専用（.dev.vars に CAPTCHA_TEST=1 を書いたときだけ有効。本番では設定しない）
  m = /^\/captcha\/_test\/answer\/([0-9a-f]{32})$/.exec(p);
  if (req.method === 'GET' && m && env.CAPTCHA_TEST === '1') {
    const rec = await st.peek(m[1]);
    return rec ? json({ answer: rec.answer }) : json({ error: 'none' }, 404);
  }

  return new Response(null, { status: 404 });
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const any = allowed.includes('*'); // "*" なら、どのサイトからでも使える
    const cors = origin && (any || allowed.includes(origin));
    let res;
    if (req.method === 'OPTIONS') res = new Response(null, { status: 204 });
    else {
      try { res = await route(req, env); }
      catch (e) { console.error(e); res = json({ error: 'server_error' }, 500); }
    }
    if (cors) {
      res = new Response(res.body, res);
      res.headers.set('Access-Control-Allow-Origin', any ? '*' : origin);
      if (!any) res.headers.set('Vary', 'Origin');
      res.headers.set('Access-Control-Allow-Headers', 'Content-Type');
      res.headers.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    }
    return res;
  }
};
