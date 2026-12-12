// Horizonte sintético: muestrea el relieve (MDT fino del IGN en España,
// Copernicus vía Open-Meteo fuera de ella; ver api/_mdt.js)
// en abanico desde la posición y rumbo dados y devuelve el ángulo máximo
// del terreno por cada desplazamiento. Va por servidor con caché CDN de
// un día por zona: desde el navegador, Open-Meteo devuelve 429 por exceso
// de peticiones (verificado el 11-dic-2026).

import { obtenerElevaciones } from './_mdt.js';
import { proteger } from './_limite.js';

export const maxDuration = 60;

function destino(pos, rumbo, metros) {
  const delta = metros / 6371000, theta = rumbo * Math.PI / 180;
  const lat1 = pos.lat * Math.PI / 180, lon1 = pos.lon * Math.PI / 180;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(delta) +
    Math.cos(lat1) * Math.sin(delta) * Math.cos(theta));
  const lon2 = lon1 + Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(lat1),
    Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2));
  return [lat2 * 180 / Math.PI, lon2 * 180 / Math.PI];
}

export default async function handler(req, res) {
  if (proteger(req, res, { clave: 'horizonte', maxHora: 120, maxDia: 600 })) return;
  const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
  const rumbo = parseFloat(req.query.rumbo), alt = parseFloat(req.query.alt);
  if (![lat, lon, rumbo].every(Number.isFinite)) {
    return res.status(400).json({ error: 'Faltan lat, lon o rumbo.' });
  }
  const pos = { lat, lon };
  const ancho = Math.min(Math.max(parseFloat(req.query.ancho) || 104, 40), 140);
  const desplazamientos = [];
  for (let d = -Math.floor(ancho / 2); d <= ancho / 2; d += 4) desplazamientos.push(d);
  const distancias = [];
  for (let i = 0; i < 14; i++) distancias.push(800 * Math.pow(60000 / 800, i / 13));
  const puntos = [[lat, lon]];
  for (const d of desplazamientos)
    for (const metros of distancias) puntos.push(destino(pos, rumbo + d, metros));
  try {
    const { elevaciones } = await obtenerElevaciones(puntos);
    const altObs = (Number.isFinite(alt) ? alt : elevaciones[0]) + 2;
    const angulos = desplazamientos.map((_, i) => {
      let maximo = -2;
      distancias.forEach((metros, j) => {
        const ele = elevaciones[1 + i * distancias.length + j];
        const angulo = Math.atan2(ele - altObs - (metros * metros) / (2 * 6371000), metros) * 180 / Math.PI;
        if (angulo > maximo) maximo = angulo;
      });
      return Math.round(maximo * 100) / 100;
    });
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({ desplazamientos, angulos });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
}
