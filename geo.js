// Lógica geográfica pura (sin DOM): se prueba en Node y se usa en el navegador.
const R = 6371000;
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;

export function distanciaM(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat/2)**2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon/2)**2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function rumboDeg(a, b) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
            Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

// Diferencia con signo: positivo = la cumbre queda a la derecha del rumbo de cámara.
export function diferenciaAngular( rumboCamara, rumboCumbre) {
  return ((rumboCumbre - rumboCamara + 540) % 360) - 180;
}

// Posición horizontal de una cumbre en la foto (px desde la izquierda):
// la cumbre que está en el rumbo de la cámara cae en el centro; cada grado
// de diferencia desplaza (ancho / encuadre) px. Fuera del encuadre, sin
// rumbo o con datos inválidos, null: no se dibuja marca.
export function posicionXEnFoto(diferenciaDeg, anchoPx, encuadreDeg) {
  if (diferenciaDeg === null || diferenciaDeg === undefined ||
      !Number.isFinite(anchoPx) || anchoPx <= 0 ||
      !Number.isFinite(encuadreDeg) || encuadreDeg <= 0) return null;
  if (Math.abs(diferenciaDeg) > encuadreDeg / 2) return null;
  return anchoPx / 2 + (diferenciaDeg / encuadreDeg) * anchoPx;
}

export function alturaAparenteDeg(distM, eleCumbre, eleObservador) {
  if (!Number.isFinite(eleCumbre) || distM <= 0) return null;
  const obs = Number.isFinite(eleObservador) ? eleObservador : 0;
  // Corrección simple de curvatura terrestre (caída ~ d²/2R).
  const caida = (distM * distM) / (2 * R);
  return deg(Math.atan2(eleCumbre - obs - caida, distM));
}

export function puntuarCandidatas(cumbres, posicion, rumboCamara, opciones = {}) {
  const max = opciones.max ?? 16;
  const cono = opciones.conoDeg ?? 55;
  const eleObs = posicion.altitud;
  const vistas = new Map();
  for (const c of cumbres) {
    if (!c.nombre || !Number.isFinite(c.lat) || !Number.isFinite(c.lon)) continue;
    const dist = distanciaM(posicion, c);
    if (dist < 300) continue; // estamos prácticamente encima
    const rumbo = rumboDeg(posicion, c);
    const dif = Number.isFinite(rumboCamara) ? diferenciaAngular(rumboCamara, rumbo) : null;
    if (dif !== null && Math.abs(dif) > cono) continue;
    const aparente = alturaAparenteDeg(dist, c.ele, eleObs);
    // Puntuación: manda cuánto sobresale en el horizonte; penalizan salirse del
    // centro del encuadre y estar muy lejos. Sin altitud, se estima por distancia.
    let puntos = (aparente !== null ? aparente * 8 : 6)
               - (dif !== null ? Math.abs(dif) * 0.18 : 0)
               - (dist / 1000) * 0.03
               + (Number.isFinite(c.ele) ? c.ele / 350 : 0);
    const candidata = {
      nombre: c.nombre, lat: c.lat, lon: c.lon,
      ele: Number.isFinite(c.ele) ? Math.round(c.ele) : null,
      distanciaKm: Math.round(dist / 100) / 10,
      rumbo: Math.round(rumbo),
      diferenciaDeg: dif !== null ? Math.round(dif) : null,
      posicionFoto: dif === null ? 'desconocida'
        : (dif < -cono / 3 ? 'izquierda' : dif > cono / 3 ? 'derecha' : 'centro'),
      alturaAparenteDeg: aparente !== null ? Math.round(aparente * 100) / 100 : null,
      puntos: Math.round(puntos * 100) / 100,
    };
    const previa = vistas.get(c.nombre.toLowerCase());
    if (!previa || candidata.puntos > previa.puntos) vistas.set(c.nombre.toLowerCase(), candidata);
  }
  const ordenadas = [...vistas.values()].sort((a, b) => b.puntos - a.puntos);
  const elegidas = ordenadas.slice(0, max);
  // La cumbre más alta del cono entra siempre: suele ser la principal aunque
  // esté lejos y las sierras cercanas sobresalgan más en el horizonte.
  const masAlta = ordenadas.filter(c => c.ele !== null)
    .sort((a, b) => b.ele - a.ele)[0];
  if (masAlta && !elegidas.includes(masAlta) && elegidas.length) {
    elegidas[elegidas.length - 1] = masAlta;
  }
  // Colina de primer plano: mucho más baja que la cumbre dominante del cono
  // y mucho más cerca. Se marca como dato para que el modelo no la elija
  // principal solo por estar en el centro (casos Maigmó y Ubiña).
  if (masAlta) {
    for (const c of elegidas) {
      c.primerPlano = c !== masAlta && c.ele !== null &&
        masAlta.ele - c.ele >= 400 && c.distanciaKm * 2 <= masAlta.distanciaKm;
    }
  }
  // Cumbre dominante cercana: cerca (≤10 km), cerca del centro del
  // encuadre (|diferencia| ≤10°) y la que más sobresale del cono, o al
  // menos 5° sobre el horizonte. Es la que manda en la foto cuando un
  // macizo grande domina el centro: el modelo no debe irse a una cumbre
  // lejana en el mismo rumbo (casos Gorbea del pack 4: Iermanda a 46 km
  // y Dulau a 8,8 km en vez del Gorbea a 2,4 y 9 km). Como mucho una.
  const maxAparente = Math.max(0, ...elegidas
    .map(c => c.alturaAparenteDeg).filter(v => v !== null));
  const dominantes = elegidas
    .filter(c => c.distanciaKm <= 10 && c.diferenciaDeg !== null &&
      Math.abs(c.diferenciaDeg) <= 10 && c.alturaAparenteDeg !== null &&
      (c.alturaAparenteDeg >= maxAparente || c.alturaAparenteDeg >= 5))
    .sort((a, b) => b.alturaAparenteDeg - a.alturaAparenteDeg ||
      a.distanciaKm - b.distanciaKm);
  if (dominantes.length) dominantes[0].dominanteCercana = true;
  return elegidas;
}
