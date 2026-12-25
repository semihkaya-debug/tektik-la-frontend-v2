// QR Menü: kalıcı, güncellenebilir menüler (hesapsız).
//
//   GET    /api/menu?c=<kod>                    -> { data, updated_at }
//   POST   /api/menu   { data }                 -> { code, secret }       (yeni menü)
//   PUT    /api/menu   { code, secret, data }   -> { ok: true }           (güncelle)
//   DELETE /api/menu   { code, secret }         -> { ok: true }           (yayından kaldır)
//
// Menü herkese açıktır (QR'ı okutan görür). Düzenleme için oluşturulurken verilen gizli kod gerekir;
// sunucuda sadece SHA-256 özeti saklanır. Tablo (public.menus) RLS ile tamamen kapalıdır,
// yalnızca bu dosya service key ile erişir.
// Gerekli ortam değişkeni: SUPABASE_SERVICE_KEY (api/kisalt.js ile aynı).

import { supabaseHeaders } from '../_lib/guard.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';
const ALLOWED_ORIGINS = ['https://tektik.la', 'https://www.tektik.la'];
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const MAX_BYTES = 38000;
const HOURLY_CREATE_LIMIT = 300; // tüm site için saatte en fazla yeni menü (kötüye kullanım freni)
const ACCENT_RE = /^#[0-9a-f]{6}$/i;

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}

function clip(v, max) {
  return String(v == null ? '' : v).slice(0, max);
}

// İstemciden gelen menüyü tek biçime indirger; fazlalıkları ve tipleri temizler.
function sanitize(p) {
  if (!p || typeof p !== 'object' || typeof p.n !== 'string') return null;
  const cats = (Array.isArray(p.c) ? p.c : []).slice(0, 60).map((cat) => ({
    n: clip(cat && cat.n, 60),
    i: (Array.isArray(cat && cat.i) ? cat.i : []).slice(0, 300).map((it) => ({
      n: clip(it && it.n, 80),
      p: clip(it && it.p, 30),
    })).filter((it) => it.n),
  })).filter((c) => c.i.length);
  return {
    v: 1,
    n: clip(p.n, 60),
    d: clip(p.d, 100),
    t: p.t === 'k' ? 'k' : 'a',
    a: ACCENT_RE.test(p.a || '') ? p.a : '#e8590c',
    c: cats,
  };
}

function randomString(chars, length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += chars[b % chars.length];
  return out;
}

function randomSecret() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function validCode(c) {
  return typeof c === 'string' && /^[a-z0-9]{6,12}$/.test(c);
}
function validSecret(s) {
  return typeof s === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(s);
}

function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  return !!origin && ALLOWED_ORIGINS.includes(origin);
}

function config(env) {
  return {
    url: env.SUPABASE_URL || DEFAULT_SUPABASE_URL,
    key: env.SUPABASE_SERVICE_KEY,
  };
}

function sbHeaders(key, extra = {}) {
  return supabaseHeaders(key, { 'Content-Type': 'application/json', ...extra });
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function checkSize(data) {
  return new TextEncoder().encode(JSON.stringify(data)).length <= MAX_BYTES;
}

// ---------- GET ----------
async function handleGet(request, env) {
  const { url, key } = config(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);

  const code = new URL(request.url).searchParams.get('c');
  if (!validCode(code)) return json({ error: 'Menü bulunamadı.' }, 404);

  let res;
  try {
    res = await fetch(`${url}/rest/v1/menus?code=eq.${encodeURIComponent(code)}&select=data,updated_at`, {
      headers: sbHeaders(key),
    });
  } catch {
    return json({ error: 'Menü şu an açılamadı, biraz sonra tekrar dene.' }, 502);
  }
  if (!res.ok) return json({ error: 'Menü şu an açılamadı, biraz sonra tekrar dene.' }, 502);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: 'Menü bulunamadı.' }, 404);
  return json(rows[0], 200, { 'Cache-Control': 'public, max-age=5' });
}

// ---------- POST ----------
async function handlePost(request, env) {
  if (!sameOrigin(request)) return json({ error: 'İstek reddedildi.' }, 403);
  const { url, key } = config(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);

  const body = await readBody(request);
  const data = sanitize(body && body.data);
  if (!data) return json({ error: 'Menü verisi geçersiz.' }, 400);
  if (!data.c.length) return json({ error: 'Önce en az bir ürün ekle.' }, 400);
  if (!checkSize(data)) return json({ error: 'Menü çok büyük. Ürün sayısını azalt.' }, 413);

  // Saatlik genel sınır
  try {
    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    const c = await fetch(`${url}/rest/v1/menus?select=code&created_at=gte.${encodeURIComponent(since)}`, {
      headers: sbHeaders(key, { Prefer: 'count=exact', Range: '0-0' }),
    });
    const total = parseInt((c.headers.get('Content-Range') || '').split('/')[1], 10);
    if (Number.isFinite(total) && total >= HOURLY_CREATE_LIMIT) {
      return json({ error: 'Şu an çok fazla yeni menü oluşturuluyor, biraz sonra tekrar dene.' }, 429);
    }
  } catch {
    /* sayım alınamazsa devam et */
  }

  const secret = randomSecret();
  const editHash = await sha256Hex(secret);

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomString(CODE_CHARS, 7);
    let res;
    try {
      res = await fetch(`${url}/rest/v1/menus`, {
        method: 'POST',
        headers: sbHeaders(key, { Prefer: 'return=minimal' }),
        body: JSON.stringify({ code, data, edit_hash: editHash }),
      });
    } catch {
      return json({ error: 'Menü şu an kaydedilemedi, biraz sonra tekrar dene.' }, 502);
    }
    if (res.ok) return json({ code, secret }, 201);
    if (res.status === 409) continue;
    return json({ error: 'Menü şu an kaydedilemedi, biraz sonra tekrar dene.' }, 502);
  }
  return json({ error: 'Menü şu an kaydedilemedi, biraz sonra tekrar dene.' }, 503);
}

// ---------- PUT ----------
async function handlePut(request, env) {
  if (!sameOrigin(request)) return json({ error: 'İstek reddedildi.' }, 403);
  const { url, key } = config(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);

  const body = await readBody(request);
  if (!body || !validCode(body.code) || !validSecret(body.secret)) {
    return json({ error: 'Düzenleme kodu geçersiz.' }, 403);
  }
  const data = sanitize(body.data);
  if (!data) return json({ error: 'Menü verisi geçersiz.' }, 400);
  if (!data.c.length) return json({ error: 'Önce en az bir ürün ekle.' }, 400);
  if (!checkSize(data)) return json({ error: 'Menü çok büyük. Ürün sayısını azalt.' }, 413);

  const editHash = await sha256Hex(body.secret);
  let res;
  try {
    // Kod ve gizli kod aynı filtrede: yanlışsa hiçbir satır güncellenmez.
    res = await fetch(
      `${url}/rest/v1/menus?code=eq.${encodeURIComponent(body.code)}&edit_hash=eq.${editHash}&select=code`,
      {
        method: 'PATCH',
        headers: sbHeaders(key, { Prefer: 'return=representation' }),
        body: JSON.stringify({ data, updated_at: new Date().toISOString() }),
      }
    );
  } catch {
    return json({ error: 'Menü şu an güncellenemedi, biraz sonra tekrar dene.' }, 502);
  }
  if (!res.ok) return json({ error: 'Menü şu an güncellenemedi, biraz sonra tekrar dene.' }, 502);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: 'Düzenleme kodu geçersiz.' }, 403);
  return json({ ok: true });
}

// ---------- DELETE ----------
async function handleDelete(request, env) {
  if (!sameOrigin(request)) return json({ error: 'İstek reddedildi.' }, 403);
  const { url, key } = config(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);

  const body = await readBody(request);
  if (!body || !validCode(body.code) || !validSecret(body.secret)) {
    return json({ error: 'Düzenleme kodu geçersiz.' }, 403);
  }
  const editHash = await sha256Hex(body.secret);
  let res;
  try {
    res = await fetch(
      `${url}/rest/v1/menus?code=eq.${encodeURIComponent(body.code)}&edit_hash=eq.${editHash}&select=code`,
      { method: 'DELETE', headers: sbHeaders(key, { Prefer: 'return=representation' }) }
    );
  } catch {
    return json({ error: 'Menü şu an kaldırılamadı, biraz sonra tekrar dene.' }, 502);
  }
  if (!res.ok) return json({ error: 'Menü şu an kaldırılamadı, biraz sonra tekrar dene.' }, 502);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: 'Düzenleme kodu geçersiz.' }, 403);
  return json({ ok: true });
}

export async function onRequest({ request, env }) {
  switch (request.method) {
    case 'GET': return handleGet(request, env);
    case 'POST': return handlePost(request, env);
    case 'PUT': return handlePut(request, env);
    case 'DELETE': return handleDelete(request, env);
    default: return json({ error: 'Method Not Allowed' }, 405);
  }
}
