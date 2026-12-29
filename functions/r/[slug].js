import { validateUrl, supabaseHeaders } from '../_lib/guard.js';
import { trackClick } from '../_lib/track.js';
import { passwordGate } from '../_lib/gate.js';

export async function onRequest(context) {
  const { params, env, request } = context;
  const slug = params.slug;

  const SUPABASE_URL = env.SUPABASE_URL || 'https://yxeuthrfqdquqgzwuxvm.supabase.co';
  // Okuma servis anahtarıyla yapılır (links tablosu anon'a kapatılacak). Eski ayar sadece geçiş için yedek.
  const SUPABASE_KEY = env.SUPABASE_SERVICE_KEY || env.SUPABASE_KEY;

  if (!SUPABASE_KEY) {
    return Response.redirect('https://tektik.la/?error=config', 302);
  }

  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/links?slug=eq.${encodeURIComponent(slug)}&select=original_url,expires_at,pw_hash`,
      {
        headers: supabaseHeaders(SUPABASE_KEY)
      }
    );

    const data = await res.json();

    if (!data || data.length === 0) {
      return Response.redirect('https://tektik.la/?error=notfound', 302);
    }

    const { original_url, expires_at, pw_hash } = data[0];

    if (expires_at && new Date(expires_at) < new Date()) {
      return Response.redirect('https://tektik.la/?error=expired', 302);
    }

    // Hedef engelli domain ya da geçersizse yönlendirme
    if (!validateUrl(original_url).ok) {
      return Response.redirect('https://tektik.la/?error=blocked', 302);
    }

    // Şifreli link: doğru şifre girilene kadar hedef gösterilmez ve tıklama sayılmaz
    const gate = await passwordGate(context, pw_hash, 'l:' + slug);
    if (!gate.pass) return gate.response;

    // Tıklama kaydı (ülke/cihaz/kaynak, bot ayrı) + atomik sayaç
    trackClick(context, slug, !!gate.posted);

    return Response.redirect(original_url, gate.posted ? 303 : 302);

  } catch (e) {
    return Response.redirect('https://tektik.la/?error=servererror', 302);
  }
}
