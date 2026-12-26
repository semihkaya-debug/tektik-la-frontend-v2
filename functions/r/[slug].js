import { validateUrl, supabaseHeaders } from '../_lib/guard.js';
import { trackClick } from '../_lib/track.js';

export async function onRequest(context) {
  const { params, env } = context;
  const slug = params.slug;

  const SUPABASE_URL = env.SUPABASE_URL || 'https://yxeuthrfqdquqgzwuxvm.supabase.co';
  // Okuma servis anahtarıyla yapılır (links tablosu anon'a kapatılacak). Eski ayar sadece geçiş için yedek.
  const SUPABASE_KEY = env.SUPABASE_SERVICE_KEY || env.SUPABASE_KEY;

  if (!SUPABASE_KEY) {
    return Response.redirect('https://tektik.la/?error=config', 302);
  }

  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/links?slug=eq.${encodeURIComponent(slug)}&select=original_url,expires_at`,
      {
        headers: supabaseHeaders(SUPABASE_KEY)
      }
    );

    const data = await res.json();

    if (!data || data.length === 0) {
      return Response.redirect('https://tektik.la/?error=notfound', 302);
    }

    const { original_url, expires_at } = data[0];

    if (expires_at && new Date(expires_at) < new Date()) {
      return Response.redirect('https://tektik.la/?error=expired', 302);
    }

    // Hedef engelli domain ya da geçersizse yönlendirme
    if (!validateUrl(original_url).ok) {
      return Response.redirect('https://tektik.la/?error=blocked', 302);
    }

    // Tıklama kaydı (ülke/cihaz/kaynak, bot ayrı) + atomik sayaç
    trackClick(context, slug);

    return Response.redirect(original_url, 302);

  } catch (e) {
    return Response.redirect('https://tektik.la/?error=servererror', 302);
  }
}
