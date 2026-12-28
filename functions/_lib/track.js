// Tıklama kaydı: t1.ist/<slug> ve tektik.la/r/<slug> yönlendirmeleri bunu kullanır.
// Kişisel veri (IP, tam User-Agent) saklanmaz: sadece ülke, cihaz türü, kaynak ve bot bilgisi.
// Not: Bu dosya onRequest* export etmediği için Cloudflare Pages'te route oluşturmaz.

import { supabaseHeaders } from './guard.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';

// Bot, önizleme ve izleme istemcileri: sayaca eklenmez, ayrı sayılır.
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebot|whatsapp|telegram|slack|discord|linkedin|pinterest|embedly|quora|vkshare|skype|headless|lighthouse|pingdom|uptime|monitor|curl\/|wget|python-requests|python-urllib|aiohttp|httpclient|go-http|java\/|libwww|scrapy|node-fetch|axios|postman|googleother|read-aloud|bingpreview|yandex|baidu|duckduck|semrush|ahrefs|mj12|applebot/i;

const REFERRER_NAMES = [
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)facebook\.com$|(^|\.)fb\.com$|(^|\.)fb\.me$/, 'facebook'],
  [/^t\.co$|(^|\.)twitter\.com$|(^|\.)x\.com$/, 'x'],
  [/(^|\.)youtube\.com$|^youtu\.be$/, 'youtube'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, 'linkedin'],
  [/^t\.me$|(^|\.)telegram\.(org|me)$/, 'telegram'],
  [/(^|\.)whatsapp\.com$|^wa\.me$/, 'whatsapp'],
  [/(^|\.)bing\.com$/, 'bing'],
  [/(^|\.)yandex\.[a-z.]+$/, 'yandex'],
  [/(^|\.)duckduckgo\.com$/, 'duckduckgo'],
  [/(^|\.)pinterest\.[a-z.]+$/, 'pinterest'],
  [/(^|\.)reddit\.com$/, 'reddit'],
];

export function classify(ua, referer, purpose) {
  ua = ua || '';
  const bot = !ua || BOT_RE.test(ua) || /prefetch|prerender/i.test(purpose || '');

  let device = 'desktop';
  if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) device = 'tablet';
  else if (/mobi|android|iphone|ipod/i.test(ua)) device = 'mobile';

  let source = 'direct';
  let host = '';
  try { if (referer) host = new URL(referer).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) {}
  if (host && host !== 't1.ist' && host !== 'tektik.la') {
    const hit = REFERRER_NAMES.find(([re]) => re.test(host));
    source = hit ? hit[1] : host.slice(0, 50);
  } else if (/Instagram/i.test(ua)) source = 'instagram';
  else if (/FBAN|FBAV|FB_IAB/i.test(ua)) source = 'facebook';
  else if (/musical_ly|Bytedance|TikTok/i.test(ua)) source = 'tiktok';
  else if (/Twitter/i.test(ua)) source = 'x';
  else if (/LinkedInApp/i.test(ua)) source = 'linkedin';
  else if (/Snapchat/i.test(ua)) source = 'snapchat';
  else if (/\bLine\//i.test(ua)) source = 'line';
  return { bot, device, source };
}

export function trackClick(context, slug, allowPost) {
  const { request, env } = context;
  // HEAD ve diğerleri sayılmaz. Şifreli linkte şifre formu POST ile gelir, o durumda allowPost verilir.
  if (request.method !== 'GET' && !(allowPost && request.method === 'POST')) return;
  const key = env.SUPABASE_SERVICE_KEY;
  if (!key) return;

  const { bot, device, source } = classify(
    request.headers.get('User-Agent'),
    request.headers.get('Referer'),
    request.headers.get('Sec-Purpose') || request.headers.get('Purpose')
  );
  let country = (request.headers.get('CF-IPCountry') || (request.cf && request.cf.country) || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country) || country === 'XX' || country === 'T1') country = '';

  const base = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  context.waitUntil(
    fetch(`${base}/rest/v1/rpc/record_click`, {
      method: 'POST',
      headers: supabaseHeaders(key, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ p_slug: slug, p_country: country, p_device: device, p_source: source, p_bot: bot }),
    }).catch(() => {})
  );
}
