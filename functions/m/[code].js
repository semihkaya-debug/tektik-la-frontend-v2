// GET /m/<kod>  ->  QR menü görüntüleyicisini sunar (adres çubuğu /m/<kod> kalır).
// Daha önce _redirects içindeki "/m/*" yeniden yazımıyla yapılıyordu; bir Function daha güvenilir.
export async function onRequest(context) {
  const { request, env, params, next } = context;
  const code = Array.isArray(params.code) ? params.code[0] : params.code;
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();
  if (!/^[a-z0-9]{6,12}$/.test(code || '')) return next();

  const origin = new URL(request.url).origin;
  let res = await env.ASSETS.fetch(new Request(origin + '/qr-menu/', { method: 'GET' }));
  // Pages "güzel URL" yönlendirmesi dönerse bir kez takip et
  for (let i = 0; i < 2 && res.status >= 300 && res.status < 400 && res.headers.get('location'); i++) {
    res = await env.ASSETS.fetch(new Request(new URL(res.headers.get('location'), origin).href, { method: 'GET' }));
  }
  if (!res.ok) return next();

  const headers = new Headers(res.headers);
  headers.set('X-Robots-Tag', 'noindex');
  headers.set('Cache-Control', 'public, max-age=60');
  return new Response(request.method === 'HEAD' ? null : res.body, { status: 200, headers });
}
