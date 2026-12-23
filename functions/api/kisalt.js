// POST /api/kisalt  { "url": "https://..." }  ->  { "slug": "abc123", "short_url": "https://t1.ist/abc123" }
//
// Link kısaltma artık tarayıcıdan doğrudan Supabase'e yazılmıyor, sadece bu uçtan geçiyor.
// Gerekli ortam değişkenleri (Cloudflare Pages > Settings > Variables and Secrets):
//   SUPABASE_SERVICE_KEY  (zorunlu)  Supabase service_role key
//   SAFE_BROWSING_KEY     (önerilir) Google Safe Browsing API key
//   SUPABASE_URL          (opsiyonel) varsayılan aşağıda

import { validateUrl, isFlaggedBySafeBrowsing } from '../_lib/guard.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';
const ALLOWED_ORIGINS = ['https://tektik.la', 'https://www.tektik.la'];
const SLUG_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const LINK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

const ERRORS = {
  invalid: 'Geçersiz link. Başında http:// ya da https:// olan, gerçek bir adres gir.',
  self: 'Kısaltılmış bir t1.ist linkini tekrar kısaltamazsın.',
  shortener: 'Başka bir link kısaltıcının linkini kısaltamazsın. Asıl adresi gir.',
  known_bad: 'Bu adrese link oluşturulamıyor.',
  dynamic_dns: 'Bu adrese link oluşturulamıyor.',
  gambling: 'Bu adrese link oluşturulamıyor.',
  unsafe: 'Bu adres Google tarafından zararlı olarak işaretlenmiş, link oluşturulamadı.',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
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

  const checked = validateUrl(body && body.url);
  if (!checked.ok) {
    return json({ error: ERRORS[checked.reason] || ERRORS.invalid }, 400);
  }

  if (await isFlaggedBySafeBrowsing(checked.url, env.SAFE_BROWSING_KEY)) {
    return json({ error: ERRORS.unsafe }, 400);
  }

  const supabaseUrl = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const expiresAt = new Date(Date.now() + LINK_LIFETIME_MS).toISOString();

  // Slug çakışırsa (23505) yeniden dene
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = randomSlug();
    let res;
    try {
      res = await fetch(`${supabaseUrl}/rest/v1/links`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          slug,
          original_url: checked.url,
          expires_at: expiresAt,
          click_count: 0,
        }),
      });
    } catch {
      return json({ error: 'Şu an link oluşturulamadı, biraz sonra tekrar dene.' }, 502);
    }

    if (res.ok) {
      return json({ slug, short_url: `https://t1.ist/${slug}` }, 201);
    }
    if (res.status === 409) continue;
    return json({ error: 'Şu an link oluşturulamadı, biraz sonra tekrar dene.' }, 502);
  }

  return json({ error: 'Şu an link oluşturulamadı, biraz sonra tekrar dene.' }, 503);
}

// Diğer yöntemler (GET vb.) için
export async function onRequest() {
  return json({ error: 'Method Not Allowed' }, 405);
}
