// Verificación local del relieve fino (IGN) y de la nueva lógica de
// visibilidad de app.js, con el MDT real. No forma parte de `npm test`
// porque necesita red (teselas del IGN). Uso:
//   node tests/verificar-visibilidad.mjs
// Replica exactamente anotarVisibilidad(): 32 muestras, se excluyen los
// primeros y últimos 300 m, margen general -0,3° y tolerancia de -3°
// para candidatas cercanas (≤5 km) y que sobresalen mucho (≥10°).

import { obtenerElevaciones } from '../api/_mdt.js';
import { puntuarCandidatas } from '../geo.js';

const MUESTRAS = 32;

async function visibilidad(pos, candidata) {
  const puntos = [];
  for (let i = 0; i <= MUESTRAS; i++) {
    puntos.push([pos.lat + (candidata.lat - pos.lat) * i / MUESTRAS,
                 pos.lon + (candidata.lon - pos.lon) * i / MUESTRAS]);
  }
  const { elevaciones, fuente } = await obtenerElevaciones(puntos);
  const altObs = (Number.isFinite(pos.altitud) ? pos.altitud : elevaciones[0]) + 2;
  const total = candidata.distanciaKm * 1000;
  const angulo = (ele, d) => Math.atan2(ele - altObs - (d * d) / (2 * 6371000), d) * 180 / Math.PI;
  const angCumbre = angulo(candidata.ele, total);
  let maxIntermedio = -90;
  for (let i = 1; i < MUESTRAS; i++) {
    const d = total * i / MUESTRAS;
    if (d < 300 || total - d < 300) continue;
    maxIntermedio = Math.max(maxIntermedio, angulo(elevaciones[i], d));
  }
  const margen = Math.round((angCumbre - maxIntermedio) * 100) / 100;
  const cercanaYTorre = candidata.distanciaKm <= 5 &&
    candidata.alturaAparenteDeg !== null && candidata.alturaAparenteDeg >= 10;
  const relieveDudoso = cercanaYTorre && margen <= -0.3 && margen > -3;
  return { fuente, margen, visible: margen > -0.3 || relieveDudoso, relieveDudoso };
}

// Fotos del pack 4 que fallaron por el relieve o por cumbre lejana.
const casos = [
  { foto: '05 Aspe', pos: { lat: 42.74747, lon: -0.58145, altitud: 1627 },
    cumbre: { nombre: 'Aspe', lat: 42.762, lon: -0.575, ele: 2645 }, rumbo: 15 },
  { foto: '06 Aspe', pos: { lat: 42.74181, lon: -0.58697, altitud: 1558 },
    cumbre: { nombre: 'Aspe', lat: 42.762, lon: -0.575, ele: 2645 }, rumbo: 18 },
  { foto: '04 Gorbea', pos: { lat: 43.05085, lon: -2.79043, altitud: 1232 },
    cumbre: { nombre: 'Gorbea', lat: 43.035, lon: -2.77, ele: 1482 }, rumbo: 133 },
  { foto: '08 Gorbea', pos: { lat: 43.03485, lon: -2.65876, altitud: 731 },
    cumbre: { nombre: 'Gorbea', lat: 43.035, lon: -2.77, ele: 1482 }, rumbo: 267 },
];

for (const caso of casos) {
  const [candidata] = puntuarCandidatas([caso.cumbre], caso.pos, caso.rumbo);
  const r = await visibilidad(caso.pos, candidata);
  console.log(`${caso.foto}: dist=${candidata.distanciaKm} km aparente=${candidata.alturaAparenteDeg}° ` +
    `dominanteCercana=${!!candidata.dominanteCercana} margen=${r.margen}° ` +
    `relieveDudoso=${r.relieveDudoso} visible=${r.visible} (fuente ${r.fuente})`);
}
