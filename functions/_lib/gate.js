// Şifreli link yardımcıları: şifre özeti (PBKDF2-SHA256), doğrulama ve şifre sayfası.
// Not: Bu dosya onRequest* export etmediği için Cloudflare Pages'te route oluşturmaz.
//
// links.pw_hash biçimi: "<tuz hex>:<özet hex>". Şifrenin kendisi hiçbir yerde saklanmaz.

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

export function passwordPage(wrong) {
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
${wrong ? '<div class="err" role="alert">Şifre yanlış, tekrar dene.</div>' : ''}
<input type="password" name="p" maxlength="${PW_MAX}" placeholder="Şifre" autofocus required autocomplete="off">
<button type="submit">Devam et</button>
<p class="foot"><a href="https://tektik.la/" rel="noopener">tektik.la</a></p>
</form></body></html>`;
  return new Response(html, { status: 200, headers: PAGE_HEADERS });
}

// Şifreli link kapısı.
//   Şifre yoksa: { pass: true }
//   Şifre doğruysa (POST): { pass: true, posted: true }
//   Aksi halde: { pass: false, response } (şifre sayfası)
export async function passwordGate(request, pwHash) {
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
    if (pw && [...pw].length <= PW_MAX && (await verifyPassword(pw, pwHash))) return { pass: true, posted: true };
    return { pass: false, response: passwordPage(true) };
  }
  return { pass: false, response: passwordPage(false) };
}
