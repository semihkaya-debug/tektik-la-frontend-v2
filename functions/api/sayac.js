// GET /api/sayac  ->  { links: <toplam kisaltilan link>, clicks: <toplam insan tiklamasi> }
// Sadece toplam sayilar doner; adres, slug ya da kisi bilgisi donmez. 5 dakika onbellege alinir.
// Gerekli ortam degiskeni: SUPABASE_SERVICE_KEY

import { supabaseHeaders } from '../_lib/guard.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';

async function count(base, key, path) {
  const res = await fetch(`${base}/rest/v1/${path}`, {
    method: 'HEAD',
    headers: { ...supabaseHeaders(key), Prefer: 'count=exact', Range: '0-0' },
  });
  if (!res.ok) return null;
  const m = /\/(\d+)$/.exec(res.headers.get('Content-Range') || '');
  return m ? parseInt(m[1], 10) : null;
}

export async function onRequestGet({ env }) {
  const key = env.SUPABASE_SERVICE_KEY;
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=60, s-maxage=300',
    'Access-Control-Allow-Origin': '*',
  };
  if (!key) return new Response(JSON.stringify({ links: null, clicks: null }), { status: 200, headers: { ...headers, 'Cache-Control': 'no-store' } });
  const base = (env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/$/, '');
  try {
    const [links, clicks] = await Promise.all([
      count(base, key, 'links?select=id'),
      count(base, key, 'clicks?select=id&is_bot=eq.false'),
    ]);
    return new Response(JSON.stringify({ links, clicks }), { status: 200, headers });
  } catch {
    return new Response(JSON.stringify({ links: null, clicks: null }), { status: 200, headers: { ...headers, 'Cache-Control': 'no-store' } });
  }
}
