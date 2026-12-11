// Cumbres con nombre en 60 km desde un punto, vía espejos de Overpass.
// Va en servidor porque los espejos públicos tardan (20-30 s en zonas con
// muchas cumbres) y algunos bloquean peticiones desde el navegador.
// Se lanzan todos en paralelo y gana el primero que responda bien.

export const maxDuration = 60;

const SERVIDORES = [
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

async function consultar(servidor, consulta) {
  const respuesta = await fetch(servidor, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'MontesEnFoto/0.1 (app personal de identificacion de montes)',
    },
    body: 'data=' + encodeURIComponent(consulta),
    signal: AbortSignal.timeout(45000),
  });
  if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);
  const datos = await respuesta.json();
  if (!datos || !Array.isArray(datos.elements)) throw new Error('Sin elements');
  return datos.elements.map(n => ({
    nombre: n.tags?.name, lat: n.lat, lon: n.lon,
    ele: n.tags?.ele ? parseFloat(String(n.tags.ele).replace(',', '.')) : null,
  })).filter(c => c.nombre);
}

export default async function handler(req, res) {
  const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
  const radio = Math.min(80000, Math.max(5000, parseInt(req.query.radio) || 60000));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
      Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: 'Faltan lat/lon válidos.' });
  }
  const consulta = `[out:json][timeout:40];(node["natural"="peak"]["name"](around:${radio},${lat},${lon});node["natural"="volcano"]["name"](around:${radio},${lat},${lon}));out body;`;
  try {
    const cumbres = await Promise.any(SERVIDORES.map(s => consultar(s, consulta)));
    // Las cumbres no se mueven: caché CDN de un día por zona.
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({ cumbres });
  } catch {
    return res.status(502).json({ error: 'OpenStreetMap saturado en todos los espejos.' });
  }
}
