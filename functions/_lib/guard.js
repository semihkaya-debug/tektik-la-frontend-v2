// Kısa link koruması: URL doğrulama + engelli domain kontrolü.
// Hem link oluşturulurken (api/kisalt) hem de yönlendirirken (t1.ist, /r/slug) kullanılır.
// Not: Bu dosya onRequest* export etmediği için Cloudflare Pages'te route oluşturmaz.

// Kendi domainimiz: t1.ist linki başka bir t1.ist linkine yönlendirirse zincirleme olur.
const SELF_HOSTS = ['t1.ist', 'www.t1.ist'];

// Başka link kısaltıcılara zincirleme, phishing'in en yaygın saklanma yöntemi.
const SHORTENERS = [
  'bit.ly', 'tinyurl.com', 't.co', 'is.gd', 'cutt.ly', 'rb.gy', 'shorturl.at',
  'ow.ly', 'buff.ly', 'goo.gl', 'tiny.cc', 't2m.io', 'kisa.link', 'v.gd', 'bl.ink',
];

// Daha önce kötüye kullanılan domainler.
const KNOWN_BAD = [
  'creatorverifyinformation.com',
  'twilightparadox.com',
  'jumpingcrab.com',
  'betgit.com',
  'maltbahis564.com',
  'bahsegel.com',
  'bet365.com',
];

// Ücretsiz dinamik DNS ve tünel servisleri: meşru kısa link hedefi olmaları çok nadir,
// phishing'de çok sık kullanılıyorlar.
const DYNAMIC_DNS_AND_TUNNELS = [
  'duckdns.org', 'ddns.net', 'no-ip.org', 'no-ip.biz', 'no-ip.info', 'hopto.org',
  'zapto.org', 'serveo.net', 'ngrok.io', 'ngrok-free.app', 'ngrok.app',
  'trycloudflare.com', 'loca.lt', 'myftp.org', 'sytes.net',
];

// Kumar: hostname içinde geçmesi yeterli.
const GAMBLING_PATTERN = /(bahis|casino|jojobet|betboo|1xbet|\bbet\d{2,})/i;

function matchesDomain(hostname, list) {
  return list.some((d) => hostname === d || hostname.endsWith('.' + d));
}

// Serbest metinde (başlık, mesaj, buton yazısı) kumar kelimesi geçiyor mu? Gizli sayfa gibi kullanıcı metni için.
export function textLooksGambling(text) {
  return GAMBLING_PATTERN.test(String(text == null ? '' : text));
}

// Dönüş: null (sorun yok) ya da engelleme nedeni (string).
export function blockedReason(hostname) {
  const h = hostname.toLowerCase();
  if (matchesDomain(h, SELF_HOSTS)) return 'self';
  if (matchesDomain(h, SHORTENERS)) return 'shortener';
  if (matchesDomain(h, KNOWN_BAD)) return 'known_bad';
  if (matchesDomain(h, DYNAMIC_DNS_AND_TUNNELS)) return 'dynamic_dns';
  if (GAMBLING_PATTERN.test(h)) return 'gambling';
  return null;
}

// Ham girişi doğrular. Dönüş: { ok: true, url } ya da { ok: false, reason }.
export function validateUrl(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'invalid' };
  let input = raw.trim();
  if (!input || input.length > 2048) return { ok: false, reason: 'invalid' };
  if (!/^https?:\/\//i.test(input)) input = 'https://' + input;

  let u;
  try {
    u = new URL(input);
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: 'invalid' };
  // https://google.com@evil.com gibi kimlik bilgisiyle gizleme
  if (u.username || u.password) return { ok: false, reason: 'invalid' };

  const host = u.hostname.toLowerCase();
  // Gerçek bir domain olmalı: nokta içermeli, IP / localhost / iç ağ olmamalı
  if (!host.includes('.')) return { ok: false, reason: 'invalid' };
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) return { ok: false, reason: 'invalid' };
  if (/\.(local|internal|localhost|lan)$/.test(host)) return { ok: false, reason: 'invalid' };
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) && !host.includes('xn--')) return { ok: false, reason: 'invalid' };
  // Punycode (xn--) homograf saldırılarında kullanılır
  if (host.split('.').some((p) => p.startsWith('xn--'))) return { ok: false, reason: 'invalid' };

  const blocked = blockedReason(host);
  if (blocked) return { ok: false, reason: blocked };

  return { ok: true, url: u.toString() };
}

// Google Safe Browsing. Anahtar yoksa ya da servis cevap vermezse kontrol atlanır
// (diğer kontroller yine çalışır). Dönüş: true = zararlı.
export async function isFlaggedBySafeBrowsing(url, apiKey) {
  if (!apiKey) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetch(
      `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          client: { clientId: 'tektik-la', clientVersion: '1.0' },
          threatInfo: {
            threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
            platformTypes: ['ANY_PLATFORM'],
            threatEntryTypes: ['URL'],
            threatEntries: [{ url }],
          },
        }),
      }
    );
    if (!res.ok) return false;
    const data = await res.json();
    return Array.isArray(data.matches) && data.matches.length > 0;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Supabase istek başlıkları. Yeni tip anahtarlar (sb_secret_..., sb_publishable_...) JWT değildir,
// sadece apikey başlığında gönderilir. Eski tip (eyJ... JWT) anahtarlar Authorization'a da gider.
export function supabaseHeaders(key, extra = {}) {
  const h = { apikey: key, ...extra };
  if (typeof key === 'string' && key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`;
  return h;
}
