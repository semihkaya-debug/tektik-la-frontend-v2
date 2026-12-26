// GET /api/stats?s=<slug>&k=<istatistik kodu>  ->  link istatistikleri (JSON)
// Kod yanlışsa ya da link yoksa 404. Kodun kendisi saklanmaz, sadece SHA-256 özeti karşılaştırılır.
// Gerekli ortam değişkeni: SUPABASE_SERVICE_KEY

import { supabaseHeaders } from '../_lib/guard.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestGet({ request, env }) {
  const key = env.SUPABASE_SERVICE_KEY;
  if (!key) return json({ error: 'Sunucu yapılandırması eksik.' }, 500);

  const u = new URL(request.url);
  const slug = u.searchParams.get('s') || '';
  const secret = u.searchParams.get('k') || '';
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(slug) || !/^[A-Za-z0-9_-]{16,64}$/.test(secret)) {
    return json({ error: 'İstatistik linki geçersiz.' }, 404);
  }

  const base = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  let res;
  try {
    res = await fetch(`${base}/rest/v1/rpc/link_stats`, {
      method: 'POST',
      headers: supabaseHeaders(key, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ p_slug: slug, p_hash: await sha256Hex(secret) }),
    });
  } catch {
    return json({ error: 'Şu an istatistik alınamadı.' }, 502);
  }
  if (!res.ok) return json({ error: 'Şu an istatistik alınamadı.' }, 502);

  const data = await res.json().catch(() => null);
  if (!data) return json({ error: 'İstatistik linki geçersiz ya da linkin süresi dolmuş.' }, 404);
  return json(data);
}

export async function onRequest() {
  return json({ error: 'Method Not Allowed' }, 405);
}
