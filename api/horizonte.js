// Horizonte sintético: muestrea el relieve (Copernicus DEM vía Open-Meteo)
// en abanico desde la posición y rumbo dados y devuelve el ángulo máximo
// del terreno por cada desplazamiento. Va por servidor con caché CDN de
// un día por zona: desde el navegador, Open-Meteo devuelve 429 por exceso
// de peticiones (verificado el 11-dic-2026).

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
    const elevaciones = [];
    for (let i = 0; i < puntos.length; i += 100) {
      const lote = puntos.slice(i, i + 100);
      const url = 'https://api.open-meteo.com/v1/elevation?latitude=' +
        lote.map(p => p[0].toFixed(5)).join(',') + '&longitude=' +
        lote.map(p => p[1].toFixed(5)).join(',');
      const respuesta = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!respuesta.ok) throw new Error('Open-Meteo ' + respuesta.status);
      elevaciones.push(...(await respuesta.json()).elevation);
    }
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
