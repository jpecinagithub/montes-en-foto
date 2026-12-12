// Alturas en lote con el MDT fino del IGN (España) y respaldo a
// Open-Meteo. El navegador y el horizonte sintético piden aquí en vez
// de llamar a Open-Meteo directamente: así el relieve fino se usa en
// un solo sitio y con caché de teselas en el servidor.
//
// POST {"puntos": [[lat, lon], ...]} (máx. 300) -> {"elevaciones": [...], "fuente": "ign|open-meteo|mixta"}
// GET  ?lat=42.7,42.8&lon=-0.58,-0.59 (mismo formato, para pruebas)

import { obtenerElevaciones } from './_mdt.js';
import { proteger } from './_limite.js';

export const maxDuration = 60;

export default async function handler(req, res) {
  if (proteger(req, res, { clave: 'elevacion', maxHora: 180, maxDia: 900 })) return;
  let puntos = null;
  try {
    if (req.method === 'POST') {
      const cuerpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      puntos = cuerpo.puntos;
    } else if (req.method === 'GET') {
      const lats = String(req.query.lat || '').split(',').map(Number);
      const lons = String(req.query.lon || '').split(',').map(Number);
      if (lats.length === lons.length) puntos = lats.map((lat, i) => [lat, lons[i]]);
    } else {
      return res.status(405).json({ error: 'Método no permitido.' });
    }
  } catch {
    return res.status(400).json({ error: 'Cuerpo JSON no válido.' });
  }
  if (!Array.isArray(puntos) || !puntos.length || puntos.length > 300 ||
      !puntos.every(p => Array.isArray(p) && p.length === 2 &&
        p.every(v => Number.isFinite(v)) &&
        Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180)) {
    return res.status(400).json({ error: 'Puntos no válidos (máx. 300 pares lat,lon).' });
  }
  try {
    const { elevaciones, fuente } = await obtenerElevaciones(puntos);
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({ elevaciones, fuente });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
}
