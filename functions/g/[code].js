// GET/POST /g/<kod>  ->  şifreli "gizli sayfa". Şifre doğruysa içerik sunucuda üretilir (veri önce şifre olmadan hiç gönderilmez).
// Doğrulama sonrası 12 saatlik bir çerez bırakılır, sayfa yenilenince şifre tekrar sorulmaz.

import { supabaseHeaders } from '../_lib/guard.js';
import { passwordGate } from '../_lib/gate.js';
import { contentPage, notFoundPage, accessToken, accessCookie, cookieName, readCookie, sameToken } from '../_lib/gizli.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';

export async function onRequest(context) {
  const { request, env, params, next } = context;
  const code = Array.isArray(params.code) ? params.code[0] : params.code;
  if (!/^[a-z0-9]{6,12}$/.test(code || '')) return next();
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) return new Response('Method Not Allowed', { status: 405 });

  // Kullanıcı içeriği ana alan adında gösterilmez: eski tektik.la/g/<kod> linkleri t1.ist'e gider.
  // 302/303 bilerek: t1.ist bırakılırsa tarayıcılarda kalıcı yönlendirme kalmasın.
  const host = new URL(request.url).hostname;
  if (host === 'tektik.la' || host === 'www.tektik.la') {
    return new Response(null, {
      status: request.method === 'POST' ? 303 : 302,
      headers: { Location: `https://t1.ist/g/${code}`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });
  }

  const key = env.SUPABASE_SERVICE_KEY;
  if (!key) return new Response('Sunucu yapılandırması eksik.', { status: 500 });
  const base = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;

  let row;
  try {
    const res = await fetch(`${base}/rest/v1/secret_pages?code=eq.${encodeURIComponent(code)}&select=data,pw_hash,expires_at`, {
      headers: supabaseHeaders(key),
    });
    if (!res.ok) return new Response('Şu an açılamadı, biraz sonra tekrar dene.', { status: 502 });
    const rows = await res.json();
    row = Array.isArray(rows) ? rows[0] : null;
  } catch {
    return new Response('Şu an açılamadı, biraz sonra tekrar dene.', { status: 502 });
  }
  if (!row || (row.expires_at && new Date(row.expires_at) < new Date())) return notFoundPage();

  // Çerezle daha önce doğrulanmış mı?
  const token = await accessToken(key, code, row.pw_hash);
  if (sameToken(readCookie(request, cookieName(code)), token)) {
    return contentPage(code, row.data);
  }

  const gate = await passwordGate(context, row.pw_hash, 'g:' + code);
  if (!gate.pass) return gate.response;

  // Şifre doğru (POST): çerezi bırak ve GET'e yönlendir, yenileme sorun çıkarmasın
  return new Response(null, {
    status: 303,
    headers: { Location: `/g/${code}`, 'Set-Cookie': accessCookie(code, token), 'Cache-Control': 'no-store' },
  });
}
