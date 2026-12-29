// Gizli sayfa: şifreyi bilenin görebildiği, sahibinin yazdığı tek sayfa (kullanıcı içeriği/yorum yok).
//
//   POST   /api/gizli  { data, password, days? }                    -> { code, secret, url, expires_at }
//   GET    /api/gizli?c=<kod>&k=<düzenleme kodu>                    -> { data, expires_at }   (sahibi düzenlemek için okur)
//   PUT    /api/gizli  { code, secret, data, password? }            -> { ok: true }
//   DELETE /api/gizli  { code, secret }                             -> { ok: true }
//
// Görüntüleme: https://t1.ist/g/<kod> (functions/g/[code].js). Tablo (public.secret_pages) RLS ile tamamen kapalıdır,
// yalnızca service key ile erişilir. Şifre PBKDF2, düzenleme kodu SHA-256 özeti olarak saklanır.
// Gerekli ortam değişkeni: SUPABASE_SERVICE_KEY (api/kisalt.js ile aynı).

import { supabaseHeaders } from '../_lib/guard.js';
import { hashPassword, validPassword, PW_MIN, PW_MAX } from '../_lib/gate.js';
import { sanitizePage } from '../_lib/gizli.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';
const ALLOWED_ORIGINS = ['https://tektik.la', 'https://www.tektik.la'];
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const ALLOWED_DAYS = [3, 21]; // varsayılan 21
const DEFAULT_DAYS = 21;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOURLY_CREATE_LIMIT = 200; // tüm site için saatte en fazla yeni gizli sayfa (kötüye kullanım freni)
const PW_ERROR = `Şifre ${PW_MIN} ile ${PW_MAX} karakter arasında olmalı.`;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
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
const validCode = (c) => typeof c === 'string' && /^[a-z0-9]{6,12}$/.test(c);
const validSecret = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(s);
const sameOrigin = (request) => {
  const o = request.headers.get('Origin');
  return !!o && ALLOWED_ORIGINS.includes(o);
};
const cfg = (env) => ({ url: env.SUPABASE_URL || DEFAULT_SUPABASE_URL, key: env.SUPABASE_SERVICE_KEY });
const sb = (key, extra = {}) => supabaseHeaders(key, { 'Content-Type': 'application/json', ...extra });
async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}
const notExpired = () => `or=(expires_at.is.null,expires_at.gt.${encodeURIComponent(new Date().toISOString())})`;

// ---------- POST (oluştur) ----------
async function handlePost(request, env) {
  if (!sameOrigin(request)) return json({ error: 'İstek reddedildi.' }, 403);
  const { url, key } = cfg(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);

  const body = await readBody(request);
  if (!body) return json({ error: 'Sayfa verisi geçersiz.' }, 400);
  if (!validPassword(body.password)) return json({ error: PW_ERROR }, 400);
  const page = sanitizePage(body.data);
  if (!page.ok) return json({ error: page.error }, 400);
  const askedDays = Number(body.days);
  const days = ALLOWED_DAYS.includes(askedDays) ? askedDays : DEFAULT_DAYS;

  // Saatlik genel sınır
  try {
    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    const c = await fetch(`${url}/rest/v1/secret_pages?select=code&created_at=gte.${encodeURIComponent(since)}`, {
      headers: sb(key, { Prefer: 'count=exact', Range: '0-0' }),
    });
    const total = parseInt((c.headers.get('Content-Range') || '').split('/')[1], 10);
    if (Number.isFinite(total) && total >= HOURLY_CREATE_LIMIT) {
      return json({ error: 'Şu an çok fazla yeni sayfa oluşturuluyor, biraz sonra tekrar dene.' }, 429);
    }
  } catch { /* sayım alınamazsa devam et */ }

  const secret = randomSecret();
  const editHash = await sha256Hex(secret);
  const pwHash = await hashPassword(body.password);
  const expiresAt = new Date(Date.now() + days * DAY_MS).toISOString();

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomString(CODE_CHARS, 7);
    let res;
    try {
      res = await fetch(`${url}/rest/v1/secret_pages`, {
        method: 'POST',
        headers: sb(key, { Prefer: 'return=minimal' }),
        body: JSON.stringify({ code, data: page.data, pw_hash: pwHash, edit_hash: editHash, expires_at: expiresAt }),
      });
    } catch {
      return json({ error: 'Şu an kaydedilemedi, biraz sonra tekrar dene.' }, 502);
    }
    if (res.ok) return json({ code, secret, url: `https://t1.ist/g/${code}`, expires_at: expiresAt }, 201);
    if (res.status === 409) continue;
    return json({ error: 'Şu an kaydedilemedi, biraz sonra tekrar dene.' }, 502);
  }
  return json({ error: 'Şu an kaydedilemedi, biraz sonra tekrar dene.' }, 503);
}

// ---------- GET (sahibi için oku) ----------
async function handleGet(request, env) {
  const { url, key } = cfg(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);
  const u = new URL(request.url);
  const code = u.searchParams.get('c');
  const secret = u.searchParams.get('k');
  if (!validCode(code) || !validSecret(secret)) return json({ error: 'Düzenleme linki geçersiz.' }, 404);
  const editHash = await sha256Hex(secret);
  let res;
  try {
    res = await fetch(`${url}/rest/v1/secret_pages?code=eq.${encodeURIComponent(code)}&edit_hash=eq.${editHash}&${notExpired()}&select=data,expires_at`, { headers: sb(key) });
  } catch {
    return json({ error: 'Şu an açılamadı, biraz sonra tekrar dene.' }, 502);
  }
  if (!res.ok) return json({ error: 'Şu an açılamadı, biraz sonra tekrar dene.' }, 502);
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: 'Düzenleme linki geçersiz ya da sayfanın süresi dolmuş.' }, 404);
  return json({ data: rows[0].data, expires_at: rows[0].expires_at });
}

// ---------- PUT (güncelle) ----------
async function handlePut(request, env) {
  if (!sameOrigin(request)) return json({ error: 'İstek reddedildi.' }, 403);
  const { url, key } = cfg(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);
  const body = await readBody(request);
  if (!body || !validCode(body.code) || !validSecret(body.secret)) return json({ error: 'Düzenleme linki geçersiz.' }, 403);
  const page = sanitizePage(body.data);
  if (!page.ok) return json({ error: page.error }, 400);
  const patch = { data: page.data, updated_at: new Date().toISOString() };
  if (body.password !== undefined && body.password !== null && body.password !== '') {
    if (!validPassword(body.password)) return json({ error: PW_ERROR }, 400);
    patch.pw_hash = await hashPassword(body.password);
  }
  const editHash = await sha256Hex(body.secret);
  let res;
  try {
    res = await fetch(`${url}/rest/v1/secret_pages?code=eq.${encodeURIComponent(body.code)}&edit_hash=eq.${editHash}&${notExpired()}&select=code`, {
      method: 'PATCH',
      headers: sb(key, { Prefer: 'return=representation' }),
      body: JSON.stringify(patch),
    });
  } catch {
    return json({ error: 'Şu an güncellenemedi, biraz sonra tekrar dene.' }, 502);
  }
  if (!res.ok) return json({ error: 'Şu an güncellenemedi, biraz sonra tekrar dene.' }, 502);
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: 'Düzenleme linki geçersiz ya da sayfanın süresi dolmuş.' }, 403);
  return json({ ok: true });
}

// ---------- DELETE (kaldır) ----------
async function handleDelete(request, env) {
  if (!sameOrigin(request)) return json({ error: 'İstek reddedildi.' }, 403);
  const { url, key } = cfg(env);
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);
  const body = await readBody(request);
  if (!body || !validCode(body.code) || !validSecret(body.secret)) return json({ error: 'Düzenleme linki geçersiz.' }, 403);
  const editHash = await sha256Hex(body.secret);
  let res;
  try {
    res = await fetch(`${url}/rest/v1/secret_pages?code=eq.${encodeURIComponent(body.code)}&edit_hash=eq.${editHash}&select=code`, {
      method: 'DELETE',
      headers: sb(key, { Prefer: 'return=representation' }),
    });
  } catch {
    return json({ error: 'Şu an kaldırılamadı, biraz sonra tekrar dene.' }, 502);
  }
  if (!res.ok) return json({ error: 'Şu an kaldırılamadı, biraz sonra tekrar dene.' }, 502);
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: 'Düzenleme linki geçersiz.' }, 403);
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
