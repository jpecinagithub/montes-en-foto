// Cumbres con nombre en 60 km desde un punto, vía espejos de Overpass.
// Va en servidor porque los espejos públicos tardan (20-30 s en zonas con
// muchas cumbres) y algunos bloquean peticiones desde el navegador.
// Se lanzan todos en paralelo y gana el primero que responda bien.
//
// La consulta usa una sola sentencia con regex natural~peak|volcano: la
// unión (node peak; node volcano;) la rechazaban los espejos con error de
// parseo (verificado el 12-dic-2026: HTTP 400 en todos, de ahí los 502).
// Espejos comprobados ese día: maps.vk.com y overpass-api.de responden
// (lentos); overpass.private.coffee devuelve un error HTML con HTTP 200
// (base de datos caída en su servidor) y overpass.osm.jp cierra la
// conexión: quedan al final por si se recuperan.

import { proteger } from './_limite.js';

export const maxDuration = 90;

const SERVIDORES = [
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

async function consultar(servidor, consulta, senal) {
  const respuesta = await fetch(servidor, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'MontesEnFoto/0.1 (app personal de identificacion de montes)',
    },
    body: 'data=' + encodeURIComponent(consulta),
    // Los espejos saturados tardan 40-55 s en responder (12-dic-2026):
    // con 45 s se abortaban respuestas que estaban a punto de llegar.
    signal: AbortSignal.any([AbortSignal.timeout(70000), senal]),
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
  if (proteger(req, res, { clave: 'cumbres', maxHora: 120, maxDia: 600 })) return;
  const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
  const radio = Math.min(80000, Math.max(5000, parseInt(req.query.radio) || 60000));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
      Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: 'Faltan lat/lon válidos.' });
  }
  const consulta = `[out:json][timeout:60];node["natural"~"^(peak|volcano)$"]["name"](around:${radio},${lat},${lon});out body;`;
  const controladores = SERVIDORES.map(() => new AbortController());
  try {
    const cumbres = await Promise.any(
      SERVIDORES.map((s, i) => consultar(s, consulta, controladores[i].signal)));
    controladores.forEach(c => c.abort()); // no dejar consultas huérfanas en los espejos
    // Las cumbres no se mueven: caché CDN de un día por zona.
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({ cumbres });
  } catch {
    controladores.forEach(c => c.abort());
    return res.status(502).json({ error: 'OpenStreetMap saturado en todos los espejos.' });
  }
}
