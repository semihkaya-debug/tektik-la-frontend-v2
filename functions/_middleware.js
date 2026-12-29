// ============================================
// tektik.la - Routing Middleware
// ============================================
// Bu dosya HER request'i yakalar ve karar verir:
// - Bilinen path mı? → normal serve et
// - Bilinmeyen slug? → normal 404 (bio link özelliği kaldırıldı)

import { validateUrl, supabaseHeaders } from './_lib/guard.js';
import { trackClick } from './_lib/track.js';
import { passwordGate } from './_lib/gate.js';

const RESERVED = new Set([
  'admin', 'api', 'app', 'auth', 'base64', 'blog', 'cekilis', 'cv', 'dashboard', 'fatura', 'foto',
  'functions', 'gerisayim', 'gorsel', 'gradient',
  'hashtag', 'hesap', 'home', 'iletisim', 'index',
  'json', 'kelime', 'kosullar', 'login', 'logout', 'lorem', 'markdown',
  'm', 'metin', 'password', 'pomodoro', 'profile', 'qr', 'r', 'register',
  'regex', 'renk', 'renk-tonu', 'saat', 'settings', 'sifre',
  'signup', 'static', 'tarih', 'turkce', 'www', 'yuzde', 'binary', 'html-encode', 'uuid', 'whitespace', 'barkod', 'gizlilik', 'kvkk', 'iade', 'sozlesme',
  'destek', 'yardim', 'hakkimizda', 'about', 'contact', 'help', 'support',
  'terms', 'privacy', 'forgot-password', 'reset-password',
  'istatistik', 'svg-converter', 'kdv', 'iban-dogrula', 'instagram-font', 'ip', 'qr-menu', 'pazaryeri-kar', 'teklif', 'dk2026', 'hizmetler', 'imza', 'gizli-sayfa', 'g'
]);

export async function onRequest(context) {
  const { request, next, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const hostname = url.hostname;

  // ============================================
  // t1.ist → Link kısaltma redirect
  // ============================================
  if (hostname === 't1.ist' || hostname === 'www.t1.ist') {
    const segments = path.split('/').filter(s => s.length > 0);

    if (segments.length === 0) {
      return Response.redirect('https://tektik.la', 302);
    }

    // Gizli sayfa: t1.ist/g/<kod> → functions/g/[code].js
    if (segments.length === 2 && segments[0] === 'g' && /^[a-z0-9]{6,12}$/.test(segments[1])) {
      return next();
    }

    const slug = segments[0];

    if (!/^[a-zA-Z0-9_-]+$/.test(slug)) {
      return Response.redirect('https://tektik.la', 302);
    }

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

      // Hedef engelli domain ya da geçersizse yönlendirme (eski kayıtlara karşı da koruma)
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

  // ============================================
  // tektik.la → Normal routing
  // ============================================

  // Path'in segment'lerini al
  const segments = path.split('/').filter(s => s.length > 0);
  
  // Boş path (ana sayfa) → normal serve
  if (segments.length === 0) {
    return next();
  }
  
  // 2+ segment'li path'ler (örn: /blog/yazi, /profile/ahmet) → normal serve
  if (segments.length > 1) {
    return next();
  }
  
  const slug = segments[0].toLowerCase();
  
  // Uzantılı dosyalar (favicon.svg, sitemap.xml, vs.) → normal serve
  if (slug.includes('.')) {
    return next();
  }
  
  // Rezerve isim → normal serve
  if (RESERVED.has(slug)) {
    return next();
  }
  
  // Slug formatı geçerli değil → normal serve (404'e gider)
  if (!/^[a-z0-9-]+$/i.test(segments[0])) {
    return next();
  }
  
  // Bio link kaldırıldı — bilinmeyen slug artık normal 404'e gider
  return next();
}
