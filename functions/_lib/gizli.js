// Gizli sayfa yardımcıları: veri temizleme, görüntüleme sayfası, doğrulama çerezi.
// Not: Bu dosya onRequest* export etmediği için Cloudflare Pages'te route oluşturmaz.

import { validateUrl, textLooksGambling } from './guard.js';

export const MAX_BUTTONS = 5;
export const ACCENT_RE = /^#[0-9a-f]{6}$/i;
const MAX_BYTES = 8000;

function clip(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max);
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// İstemciden gelen sayfa verisini tek biçime indirger. Dönüş: { ok: true, data } ya da { ok: false, error }.
export function sanitizePage(p) {
  if (!p || typeof p !== 'object') return { ok: false, error: 'Sayfa verisi geçersiz.' };
  const t = clip(p.t, 80);
  const m = clip(p.m, 1500);
  if (!t) return { ok: false, error: 'Bir başlık yaz.' };

  const buttons = [];
  const rawButtons = Array.isArray(p.b) ? p.b.slice(0, MAX_BUTTONS) : [];
  for (const b of rawButtons) {
    const l = clip(b && b.l, 40);
    const rawUrl = b && typeof b.u === 'string' ? b.u.trim() : '';
    if (!l && !rawUrl) continue; // boş satır
    if (!l || !rawUrl) return { ok: false, error: 'Her butonun hem yazısı hem adresi olmalı.' };
    const checked = validateUrl(rawUrl);
    if (!checked.ok) return { ok: false, error: 'Bir buton adresi geçersiz ya da izin verilmiyor.' };
    buttons.push({ l, u: checked.url });
  }

  const texts = [t, m, ...buttons.map((b) => b.l)];
  if (texts.some(textLooksGambling)) return { ok: false, error: 'Bu içerik yayınlanamıyor.' };

  const data = { v: 1, t, m, b: buttons, a: ACCENT_RE.test(p.a || '') ? p.a.toLowerCase() : '#c8f530' };
  if (new TextEncoder().encode(JSON.stringify(data)).length > MAX_BYTES) return { ok: false, error: 'İçerik çok uzun.' };
  return { ok: true, data };
}

function onAccent(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#0a0a0a' : '#ffffff';
}

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export function notFoundPage() {
  const html = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Sayfa bulunamadı</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#0d0d0d;color:#f2f2f2;font-family:system-ui,sans-serif;text-align:center}p{color:#999}a{color:#c8f530}</style></head>
<body><div><h1>Sayfa bulunamadı</h1><p>Bu gizli sayfa yok ya da süresi dolmuş.</p><p><a href="https://tektik.la/">tektik.la</a></p></div></body></html>`;
  return new Response(html, { status: 404, headers: PAGE_HEADERS });
}

// Şifre doğrulandıktan sonra gösterilen sayfa. Hedef adresler yine doğrulanır, geçersizler atlanır.
export function contentPage(code, data) {
  const accent = ACCENT_RE.test(data.a || '') ? data.a : '#c8f530';
  const fg = onAccent(accent);
  const msg = String(data.m || '').split(/\n{2,}/).map((para) => `<p>${esc(para).replace(/\n/g, '<br>')}</p>`).join('');
  const btns = (Array.isArray(data.b) ? data.b : [])
    .filter((b) => b && validateUrl(b.u).ok)
    .map((b) => `<a class="b" href="${esc(b.u)}" target="_blank" rel="noopener noreferrer nofollow ugc">${esc(b.l)}</a>`)
    .join('');
  const report = `mailto:info@tektik.la?subject=${encodeURIComponent('Gizli sayfa bildirimi: ' + code)}`;
  const html = `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(data.t)}</title>
<style>
:root{color-scheme:light dark;--bg:#fafaf7;--card:#fff;--text:#111;--text2:#666;--border:#ddd}
@media (prefers-color-scheme:dark){:root{--bg:#0d0d0d;--card:#161616;--text:#f2f2f2;--text2:#999;--border:#2a2a2a}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:28px 16px;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
main{width:100%;max-width:520px;background:var(--card);border:1px solid var(--border);border-top:4px solid ${accent};border-radius:16px;padding:28px 24px}
h1{font-size:24px;line-height:1.2;margin:0 0 14px;overflow-wrap:anywhere}
p{margin:0 0 14px;line-height:1.6;font-size:16px;overflow-wrap:anywhere}
.btns{display:flex;flex-direction:column;gap:10px;margin-top:20px}
.b{display:block;text-align:center;padding:13px 16px;border-radius:10px;background:${accent};color:${fg};font-weight:700;text-decoration:none;overflow-wrap:anywhere}
footer{margin-top:18px;font-size:12px;color:var(--text2);text-align:center;line-height:1.8}
footer a{color:var(--text2)}
</style></head><body>
<main><h1>${esc(data.t)}</h1>${msg}${btns ? `<div class="btns">${btns}</div>` : ''}</main>
<footer>Bu sayfa <a href="https://tektik.la/" rel="noopener">tektik.la</a> ile oluşturuldu · <a href="${esc(report)}">Bildir</a></footer>
</body></html>`;
  return new Response(html, { status: 200, headers: PAGE_HEADERS });
}

// Doğrulama çerezi: HMAC(service key, kod + şifre özeti). Şifre değişirse eski çerezler geçersiz olur.
async function hmacHex(key, message) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function accessToken(serviceKey, code, pwHash) {
  return hmacHex(serviceKey, 'gizli:' + code + ':' + pwHash);
}
export function cookieName(code) {
  return 'g_' + code;
}
export function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}
export function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export function accessCookie(code, token) {
  return `${cookieName(code)}=${token}; Path=/g/${code}; Max-Age=43200; HttpOnly; Secure; SameSite=Lax`;
}
