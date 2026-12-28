// POST /api/kisalt  { "url": "https://...", "days": 3 | 21 (opsiyonel, varsayılan 3), "password": "4-64 karakter (opsiyonel)" }  ->  { "slug": "abc123", "short_url": "https://t1.ist/abc123", "stats_url": "https://tektik.la/istatistik#abc123.<gizli kod>", "permanent": false, "expires_at": "<ISO tarih ya da null>", "protected": false }
// PUT  /api/kisalt  { "slug": "abc123", "secret": "<istatistik kodu>", "url": "https://yeni-hedef" }  ->  { "ok": true }   (hedef adresi sonradan değiştirir)
//
// Link kısaltma artık tarayıcıdan doğrudan Supabase'e yazılmıyor, sadece bu uçtan geçiyor.
// Gerekli ortam değişkenleri (Cloudflare Pages > Settings > Variables and Secrets):
//   SUPABASE_SERVICE_KEY  (zorunlu)  Supabase service_role key
//   SAFE_BROWSING_KEY     (önerilir) Google Safe Browsing API key
//   AGENCY_CODE           (opsiyonel) Ajans kodu. İstekte doğru kod varsa link süresiz olur (en az 16 karakter seç)
//   SUPABASE_URL          (opsiyonel) varsayılan aşağıda

import { validateUrl, isFlaggedBySafeBrowsing, supabaseHeaders } from '../_lib/guard.js';
import { hashPassword, validPassword, PW_MIN, PW_MAX } from '../_lib/gate.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';
const ALLOWED_ORIGINS = ['https://tektik.la', 'https://www.tektik.la'];
const SLUG_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ALLOWED_DAYS = [3, 21]; // ücretsiz (ajans kodsuz) linklerde seçilebilen süreler (gün); ilki varsayılan
const DAY_MS = 24 * 60 * 60 * 1000;

const ERRORS = {
  invalid: 'Geçersiz link. Başında http:// ya da https:// olan, gerçek bir adres gir.',
  self: 'Kısaltılmış bir t1.ist linkini tekrar kısaltamazsın.',
  shortener: 'Başka bir link kısaltıcının linkini kısaltamazsın. Asıl adresi gir.',
  known_bad: 'Bu adrese link oluşturulamıyor.',
  dynamic_dns: 'Bu adrese link oluşturulamıyor.',
  gambling: 'Bu adrese link oluşturulamıyor.',
  unsafe: 'Bu adres Google tarafından zararlı olarak işaretlenmiş, link oluşturulamadı.',
  password: `Şifre ${PW_MIN} ile ${PW_MAX} karakter arasında olmalı.`,
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// İstatistik kodu: linkin sahibine verilir, veritabanında sadece SHA-256 özeti tutulur.
function randomSecret() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Ajans kodu karşılaştırması: iki SHA-256 özeti sabit sürede karşılaştırılır.
async function codesMatch(given, expected) {
  const a = await sha256Hex(given);
  const b = await sha256Hex(expected);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomSlug(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += SLUG_CHARS[b % SLUG_CHARS.length];
  return out;
}

export async function onRequestPost({ request, env }) {
  // Sadece kendi sitemizden gelen istekler
  const origin = request.headers.get('Origin');
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
    return json({ error: 'İstek reddedildi.' }, 403);
  }

  const serviceKey = env.SUPABASE_SERVICE_KEY;
  if (!serviceKey) {
    return json({ error: 'Sunucu yapılandırması eksik.' }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: ERRORS.invalid }, 400);
  }

  // Ajans kodu: doğruysa link süresiz olur. Kod verilmişse ama yanlışsa ya da ayarlı değilse reddedilir.
  let permanent = false;
  const agencyCode = body && typeof body.agency_code === 'string' ? body.agency_code.trim() : '';
  if (agencyCode) {
    if (!env.AGENCY_CODE || agencyCode.length > 200 || !(await codesMatch(agencyCode, env.AGENCY_CODE))) {
      return json({ error: 'Ajans kodu geçersiz.', code: 'agency_invalid' }, 403);
    }
    permanent = true;
  }

  // İsteğe bağlı şifre: boş bırakılırsa link şifresiz olur
  let pwHash = null;
  const rawPw = body && body.password;
  if (rawPw !== undefined && rawPw !== null && rawPw !== '') {
    if (!validPassword(rawPw)) return json({ error: ERRORS.password }, 400);
    pwHash = await hashPassword(rawPw);
  }

  const checked = validateUrl(body && body.url);
  if (!checked.ok) {
    return json({ error: ERRORS[checked.reason] || ERRORS.invalid }, 400);
  }

  if (await isFlaggedBySafeBrowsing(checked.url, env.SAFE_BROWSING_KEY)) {
    return json({ error: ERRORS.unsafe }, 400);
  }

  const supabaseUrl = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const askedDays = Number(body && body.days);
  const days = ALLOWED_DAYS.includes(askedDays) ? askedDays : ALLOWED_DAYS[0];
  const expiresAt = permanent ? null : new Date(Date.now() + days * DAY_MS).toISOString();

  const secret = randomSecret();
  const statsHash = await sha256Hex(secret);

  // Slug çakışırsa (23505) yeniden dene
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = randomSlug();
    let res;
    try {
      res = await fetch(`${supabaseUrl}/rest/v1/links`, {
        method: 'POST',
        headers: supabaseHeaders(serviceKey, {
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        }),
        body: JSON.stringify({
          slug,
          original_url: checked.url,
          expires_at: expiresAt,
          click_count: 0,
          stats_hash: statsHash,
          ...(pwHash ? { pw_hash: pwHash } : {}),
        }),
      });
    } catch {
      return json({ error: 'Şu an link oluşturulamadı, biraz sonra tekrar dene.' }, 502);
    }

    if (res.ok) {
      return json({
        slug,
        short_url: `https://t1.ist/${slug}`,
        stats_url: `https://tektik.la/istatistik#${slug}.${secret}`,
        permanent,
        expires_at: expiresAt,
        protected: !!pwHash,
      }, 201);
    }
    if (res.status === 409) continue;
    return json({ error: 'Şu an link oluşturulamadı, biraz sonra tekrar dene.' }, 502);
  }

  return json({ error: 'Şu an link oluşturulamadı, biraz sonra tekrar dene.' }, 503);
}

// Hedef adresi değiştir: istatistik koduna sahip olan değiştirebilir. Yeni adres de aynı kontrollerden geçer.
export async function onRequestPut({ request, env }) {
  const origin = request.headers.get('Origin');
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
    return json({ error: 'İstek reddedildi.' }, 403);
  }
  const serviceKey = env.SUPABASE_SERVICE_KEY;
  if (!serviceKey) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);

  let body;
  try { body = await request.json(); } catch { return json({ error: ERRORS.invalid }, 400); }

  const slug = body && body.slug;
  const secret = body && body.secret;
  if (typeof slug !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(slug) || typeof secret !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(secret)) {
    return json({ error: 'İstatistik linki geçersiz.' }, 404);
  }

  const checked = validateUrl(body.url);
  if (!checked.ok) return json({ error: ERRORS[checked.reason] || ERRORS.invalid }, 400);
  if (await isFlaggedBySafeBrowsing(checked.url, env.SAFE_BROWSING_KEY)) return json({ error: ERRORS.unsafe }, 400);

  const supabaseUrl = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const hash = await sha256Hex(secret);
  const nowIso = new Date().toISOString();
  // Slug + gizli kod özeti eşleşmeli ve linkin süresi dolmamış olmalı
  const q = `slug=eq.${encodeURIComponent(slug)}&stats_hash=eq.${hash}&or=(expires_at.is.null,expires_at.gt.${encodeURIComponent(nowIso)})&select=slug`;
  let res;
  try {
    res = await fetch(`${supabaseUrl}/rest/v1/links?${q}`, {
      method: 'PATCH',
      headers: supabaseHeaders(serviceKey, { 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: JSON.stringify({ original_url: checked.url }),
    });
  } catch {
    return json({ error: 'Şu an güncellenemedi, biraz sonra tekrar dene.' }, 502);
  }
  if (!res.ok) return json({ error: 'Şu an güncellenemedi, biraz sonra tekrar dene.' }, 502);
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length === 0) {
    return json({ error: 'İstatistik linki geçersiz ya da linkin süresi dolmuş.' }, 404);
  }
  return json({ ok: true });
}

// Diğer yöntemler (GET vb.) için
export async function onRequest() {
  return json({ error: 'Method Not Allowed' }, 405);
}
