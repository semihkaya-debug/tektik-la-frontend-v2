// ============================================
// tektik.la - IP Bilgisi API
// Cloudflare Pages Function: /api/ip
// Konum bilgisi Cloudflare'ın request.cf nesnesinden gelir (yaklaşık, IP'ye göre).
// Hiçbir şey saklanmaz; yanıt sadece isteği yapan ziyaretçinin kendi bilgisidir.
// Ülke adı ve bayrak tarayıcıda country_code'dan üretilir.
// ============================================

const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export async function onRequest(context) {
  const { request } = context;
  const cf = request.cf || {};

  // Sadece Cloudflare'ın doğruladığı başlık; X-Forwarded-For istemci tarafından sahtelenebilir.
  const ip = clean(request.headers.get('CF-Connecting-IP'));

  const data = {
    ip,
    country_code: clean(cf.country),
    city: clean(cf.city),
    region: clean(cf.region),
    region_code: clean(cf.regionCode),
    timezone: clean(cf.timezone),
    isp: clean(cf.asOrganization),
    asn: Number.isFinite(cf.asn) ? cf.asn : null,
    continent: clean(cf.continent),
    is_eu: cf.isEUCountry === '1' || cf.isEUCountry === 1 || cf.isEUCountry === true,
    protocol: clean(cf.httpProtocol),
  };

  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  });
}
