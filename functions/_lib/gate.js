// Şifreli link yardımcıları: şifre özeti (PBKDF2-SHA256), doğrulama ve şifre sayfası.
// Not: Bu dosya onRequest* export etmediği için Cloudflare Pages'te route oluşturmaz.
//
// links.pw_hash biçimi: "<tuz hex>:<özet hex>". Şifrenin kendisi hiçbir yerde saklanmaz.

import { supabaseHeaders } from './guard.js';

const DEFAULT_SUPABASE_URL = 'https://yxeuthrfqdquqgzwuxvm.supabase.co';
const ITERATIONS = 100000; // Cloudflare Workers PBKDF2 üst sınırı
export const PW_MIN = 4;
export const PW_MAX = 64;

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256);
}

export function validPassword(pw) {
  return typeof pw === 'string' && [...pw].length >= PW_MIN && [...pw].length <= PW_MAX;
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return toHex(salt) + ':' + toHex(await derive(password, salt));
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const m = /^([0-9a-f]{32}):([0-9a-f]{64})$/.exec(stored);
  if (!m) return false;
  const got = toHex(await derive(password, fromHex(m[1])));
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ m[2].charCodeAt(i);
  return diff === 0;
}

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

// Deneme sınırı: aynı kişi aynı linkte 10 yanlış denemeden sonra 15 dakika bekler (süre ve sayı pw_attempt içinde).
// IP saklanmaz: anahtar, servis anahtarıyla alınmış HMAC özetidir. IPv6'da /64 ağı tek kişi sayılır.
export const MAX_FAILS = 10;

export function clientNet(ip) {
  ip = String(ip || '').trim().toLowerCase();
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.split('::');
  let parts = head ? head.split(':') : [];
  if (tail !== undefined) {
    const t = tail ? tail.split(':') : [];
    parts = [...parts, ...Array(Math.max(0, 8 - parts.length - t.length)).fill('0'), ...t];
  }
  return parts.slice(0, 4).map((p) => p.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
async function attemptKey(secret, scope, request) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const net = clientNet(request.headers.get('CF-Connecting-IP'));
  return toHex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`deneme:${scope}:${net}`)));
}
// Sayaç çalışmazsa null döner; o durumda link sahiplerini kilitlememek için şifre kontrolü sınırsız devam eder.
async function rpc(env, name, body) {
  try {
    const res = await fetch(`${env.SUPABASE_URL || DEFAULT_SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: supabaseHeaders(env.SUPABASE_SERVICE_KEY, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return res.status === 204 ? null : await res.json();
  } catch (e) { return null; }
}

// waitSec verilirse "çok fazla deneme" ekranı gösterilir (429).
export function passwordPage(wrong, waitSec = 0) {
  const minutes = Math.max(1, Math.ceil(waitSec / 60));
  const html = `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Şifreli link</title>
<style>
:root{color-scheme:light dark;--bg:#fafaf7;--card:#fff;--text:#111;--text2:#666;--border:#ddd;--accent:#6a8f00;--err:#c0392b}
@media (prefers-color-scheme:dark){:root{--bg:#0d0d0d;--card:#161616;--text:#f2f2f2;--text2:#999;--border:#2a2a2a;--accent:#c8f530;--err:#ff6b5e}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
.box{width:100%;max-width:380px;background:var(--card);border:1px solid var(--border);border-radius:16px;padding:28px 24px}
.lock{font-size:28px;margin-bottom:8px}
h1{font-size:20px;margin:0 0 6px}
p{margin:0 0 16px;color:var(--text2);font-size:14px;line-height:1.5}
input{width:100%;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:transparent;color:var(--text);font-size:16px}
input:focus{outline:none;border-color:var(--accent)}
button{width:100%;margin-top:10px;padding:12px;border:0;border-radius:10px;background:var(--accent);color:#0a0a0a;font-weight:700;font-size:15px;cursor:pointer}
.err{color:var(--err);font-size:13px;margin:0 0 10px}
.foot{margin:18px 0 0;font-size:12px;text-align:center}
.foot a{color:var(--text2)}
</style></head><body>
<form class="box" method="post" autocomplete="off">
<div class="lock" aria-hidden="true">🔒</div>
<h1>Bu link şifreli</h1>
<p>Devam etmek için linki paylaşan kişinin verdiği şifreyi gir.</p>
${waitSec > 0 ? `<div class="err" role="alert">Çok fazla deneme. ${minutes} dakika sonra tekrar dene.</div>` : wrong ? '<div class="err" role="alert">Şifre yanlış, tekrar dene.</div>' : ''}
<input type="password" name="p" maxlength="${PW_MAX}" placeholder="Şifre" autofocus required autocomplete="off">
<button type="submit">Devam et</button>
<p class="foot"><a href="https://tektik.la/" rel="noopener">tektik.la</a></p>
</form></body></html>`;
  if (waitSec > 0) return new Response(html, { status: 429, headers: { ...PAGE_HEADERS, 'Retry-After': String(waitSec) } });
  return new Response(html, { status: 200, headers: PAGE_HEADERS });
}

// Şifreli link kapısı.
//   Şifre yoksa: { pass: true }
//   Şifre doğruysa (POST): { pass: true, posted: true }
//   Aksi halde: { pass: false, response } (şifre sayfası)
// scope: denemelerin sayıldığı link (ör. 'l:<slug>', 'g:<kod>').
export async function passwordGate(context, pwHash, scope) {
  const { request, env } = context;
  if (!pwHash) return { pass: true };
  if (request.method === 'POST') {
    let pw = '';
    try {
      const ct = request.headers.get('Content-Type') || '';
      if (/application\/x-www-form-urlencoded|multipart\/form-data/i.test(ct)) {
        const form = await request.formData();
        pw = String(form.get('p') || '');
      }
    } catch (e) { pw = ''; }
    if (!pw || [...pw].length > PW_MAX) return { pass: false, response: passwordPage(true) };

    // Deneme önce sayılır, sonra şifre kontrol edilir: aynı anda gönderilen istekler sınırı aşamaz.
    let key = null;
    let att = null;
    if (env.SUPABASE_SERVICE_KEY) {
      key = await attemptKey(env.SUPABASE_SERVICE_KEY, scope, request);
      att = await rpc(env, 'pw_attempt', { p_key: key });
      if (att && att.allowed === false) return { pass: false, response: passwordPage(true, Math.max(1, att.wait || 1)) };
    }
    if (await verifyPassword(pw, pwHash)) {
      if (att) context.waitUntil(rpc(env, 'pw_clear', { p_key: key }));
      return { pass: true, posted: true };
    }
    const locked = att && att.fails >= MAX_FAILS;
    return { pass: false, response: passwordPage(true, locked ? Math.max(1, att.wait || 1) : 0) };
  }
  return { pass: false, response: passwordPage(false) };
}
