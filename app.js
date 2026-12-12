import { puntuarCandidatas, distanciaM, posicionXEnFoto } from './geo.js';
import { leerExif } from './exif.js';

const $ = id => document.getElementById(id);
const video = $('video'), fotoPrevia = $('fotoPrevia'), aviso = $('aviso');
let posicion = null;      // {lat, lon, altitud, precision}
let rumbo = null;         // grados, 0 = norte
let rumboFiable = false;
let fotoSubida = null;    // data URL
let insigniaFoto = { gps: false, rumbo: false }; // insignias fijadas por el EXIF de la foto subida
let textoParaEscuchar = '';
let campoHorizontalDeg = 75; // encuadre típico de móvil; el EXIF lo afina

const decir = t => { aviso.textContent = t; };
const cardinal = g => ['norte','noreste','este','sureste','sur','suroeste','oeste','noroeste'][Math.round(g / 45) % 8];

/* ---------- Cámara ---------- */
async function iniciarCamara() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false,
    });
    video.srcObject = stream;
  } catch {
    $('sinCamara').hidden = false;
  }
}

/* ---------- GPS ---------- */
function iniciarGps() {
  if (!('geolocation' in navigator)) { $('estadoGps').textContent = '📍 Sin GPS en este navegador'; return; }
  navigator.geolocation.watchPosition(
    p => {
      posicion = { lat: p.coords.latitude, lon: p.coords.longitude,
                   altitud: p.coords.altitude, precision: p.coords.accuracy };
      if (!insigniaFoto.gps) $('estadoGps').textContent = `📍 GPS ±${Math.round(p.coords.accuracy)} m`;
    },
    () => { if (!insigniaFoto.gps) $('estadoGps').textContent = '📍 GPS no disponible'; },
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
  );
}

/* ---------- Brújula ---------- */
function alOrientar(e) {
  let r = null;
  if (typeof e.webkitCompassHeading === 'number') r = e.webkitCompassHeading;       // iOS
  else if (e.absolute && typeof e.alpha === 'number') r = (360 - e.alpha) % 360;    // Android
  if (r === null) return;
  // Suavizado circular para que no baile.
  if (rumbo === null) rumbo = r;
  else {
    const dif = ((r - rumbo + 540) % 360) - 180;
    rumbo = (rumbo + dif * 0.25 + 360) % 360;
  }
  rumboFiable = true;
  if (!insigniaFoto.rumbo) {
    $('estadoBrujula').textContent = `🧭 Mirando al ${cardinal(rumbo)} (${Math.round(rumbo)}°)`;
  }
}

async function activarBrujula() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function') {
      const permiso = await DeviceOrientationEvent.requestPermission();
      if (permiso !== 'granted') { decir('Sin permiso de brújula: la identificación será menos certera.'); return; }
    }
    window.addEventListener('deviceorientationabsolute', alOrientar, true);
    window.addEventListener('deviceorientation', alOrientar, true);
    decir('Brújula activada. Si el rumbo parece raro, mueve el móvil en forma de ocho para calibrarla.');
  } catch {
    decir('Este navegador no deja usar la brújula.');
  }
}

/* ---------- Foto ---------- */
function capturarFoto() {
  if (fotoSubida) return fotoSubida;
  if (!video.videoWidth) return null;
  const escala = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  const lienzo = document.createElement('canvas');
  lienzo.width = Math.round(video.videoWidth * escala);
  lienzo.height = Math.round(video.videoHeight * escala);
  lienzo.getContext('2d').drawImage(video, 0, 0, lienzo.width, lienzo.height);
  return lienzo.toDataURL('image/jpeg', 0.82);
}

// La foto se reduce a 960 px como máximo antes de enviarla al modelo:
// a 1280 px cada identificación costaba ~6.000 tokens en Groq y el nivel
// gratuito (200.000/día) solo daba para unas 30 fotos/día (verificado el
// 11-dic-2026: 198.356 gastados). A 960 px la silueta se sigue viendo igual.
function reducirImagen(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const escala = Math.min(1, 960 / Math.max(img.width, img.height));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(img.width * escala);
      lienzo.height = Math.round(img.height * escala);
      lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
      URL.revokeObjectURL(img.src);
      resolve(lienzo.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- Anotación de la foto para el modelo ---------- */
// Dibuja sobre una COPIA de la foto las marcas de las candidatas en la
// posición que les corresponde por geometría (rumbo + encuadre): línea
// vertical discontinua hasta el cuarto superior y nombre arriba. Solo la
// copia que se envía al servidor; la vista previa sigue siendo la original.
// Si algo falla, se devuelve la foto sin anotar: la identificación no se
// bloquea por un dibujo.
async function anotarFoto(fotoDataUrl, candidatas, encuadreDeg) {
  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = fotoDataUrl;
  });
  const escala = Math.min(1, 960 / Math.max(img.width, img.height));
  const W = Math.round(img.width * escala), H = Math.round(img.height * escala);
  const lienzo = document.createElement('canvas');
  lienzo.width = W; lienzo.height = H;
  const ctx = lienzo.getContext('2d');
  ctx.drawImage(img, 0, 0, W, H);
  const tamFuente = Math.max(15, Math.round(W * 0.022));
  ctx.font = `600 ${tamFuente}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const altoFila = tamFuente + 12;
  const marcas = candidatas
    .filter(c => c.visibleRelieve !== false && c.diferenciaDeg !== null)
    .map(c => ({ nombre: c.nombre.length > 24 ? c.nombre.slice(0, 23) + '…' : c.nombre,
                 x: posicionXEnFoto(c.diferenciaDeg, W, encuadreDeg) }))
    .filter(m => m.x !== null);
  // Se procesan en el orden de la lista (por puntuación): las primeras, las
  // más probables, se quedan con las etiquetas; las demás, solo con la línea.
  const ocupados = [[], []]; // intervalos [x0, x1] de nombres por fila
  for (const m of marcas) {
    const anchoTxt = ctx.measureText(m.nombre).width + 16;
    const x0 = Math.max(0, m.x - anchoTxt / 2), x1 = Math.min(W, m.x + anchoTxt / 2);
    const fila = ocupados.findIndex(ints =>
      !ints.some(([a, b]) => x0 < b + 6 && x1 > a - 6));
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);
    ctx.beginPath(); ctx.moveTo(m.x, 0); ctx.lineTo(m.x, H * 0.25); ctx.stroke();
    ctx.setLineDash([]);
    if (fila < 0) continue; // sin hueco para el nombre en ninguna fila: solo queda la línea
    ocupados[fila].push([x0, x1]);
    const cy = altoFila * (fila + 0.5);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x0, cy - tamFuente / 2 - 5, x1 - x0, tamFuente + 10);
    ctx.fillStyle = '#fff';
    ctx.fillText(m.nombre, m.x, cy);
  }
  return lienzo.toDataURL('image/jpeg', 0.82);
}

/* ---------- Candidatas (OpenStreetMap / Overpass) ---------- */
// Espejos públicos globales de Overpass (mismo orden que api/cumbres.js:
// los que responden primero; private.coffee estaba caído el 12-dic-2026).
const SERVIDORES_OVERPASS = [
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

function claveCache(pos) {
  const redondea = v => (Math.round(v / 0.05) * 0.05).toFixed(2);
  return `montes-cumbres-v2-${redondea(pos.lat)}-${redondea(pos.lon)}`;
}

function leerCache(pos) {
  try {
    const guardado = JSON.parse(localStorage.getItem(claveCache(pos)) || 'null');
    if (!guardado || !Array.isArray(guardado.cumbres)) return null;
    if (Date.now() - guardado.cuando > 7 * 24 * 3600 * 1000) return null;
    return guardado.cumbres;
  } catch { return null; }
}

function guardarCache(pos, cumbres) {
  try {
    localStorage.setItem(claveCache(pos),
      JSON.stringify({ cuando: Date.now(), cumbres }));
  } catch { /* sin espacio o sin permiso: la caché es solo un extra */ }
}

async function consultarOverpass(pos, radio) {
  // Primero el intermediario propio (/api/cumbres): lanza los espejos en
  // paralelo desde el servidor y cachea por zona. Si no existe (desarrollo
  // local), se prueba en directo desde el navegador, también en paralelo.
  try {
    const lat = pos.lat.toFixed(3), lon = pos.lon.toFixed(3);
    const respuesta = await fetch(`/api/cumbres?v=2&lat=${lat}&lon=${lon}&radio=${radio}`,
      { signal: AbortSignal.timeout(80000) });
    if (respuesta.ok) {
      const datos = await respuesta.json().catch(() => null);
      if (datos && Array.isArray(datos.cumbres)) return datos.cumbres;
    }
  } catch { /* sin intermediario: directo */ }
  const consulta = `[out:json][timeout:60];node["natural"~"^(peak|volcano)$"]["name"](around:${radio},${pos.lat},${pos.lon});out body;`;
  const intentos = SERVIDORES_OVERPASS.map(async servidor => {
    const respuesta = await fetch(servidor, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent(consulta),
      signal: AbortSignal.timeout(40000),
    });
    if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);
    const datos = await respuesta.json();
    if (!datos || !Array.isArray(datos.elements)) throw new Error('Sin elements');
    return datos.elements.map(n => ({
      nombre: n.tags?.name, lat: n.lat, lon: n.lon,
      ele: n.tags?.ele ? parseFloat(String(n.tags.ele).replace(',', '.')) : null,
    })).filter(c => c.nombre);
  });
  try { return await Promise.any(intentos); } catch { return null; }
}

// Respaldo sin conexión a Overpass: 9.413 montes de España de Wikidata
// (CC0) servidos con la propia app. Menos detalle que OpenStreetMap en
// cumbres pequeñas, pero nunca está saturado.
let cumbresLocalesCache = null;
async function cumbresLocales(pos) {
  try {
    if (!cumbresLocalesCache) {
      const respuesta = await fetch('cumbres-es.json');
      if (!respuesta.ok) return null;
      cumbresLocalesCache = await respuesta.json();
    }
    return cumbresLocalesCache
      .map(([nombre, lat, lon, ele]) => ({ nombre, lat, lon, ele }))
      .filter(c => distanciaM(pos, c) <= 60000);
  } catch { return null; }
}

// Visibilidad según el relieve (MDT fino del IGN, 5 m, vía /api/elevacion;
// fuera de España o si el IGN falla, Copernicus vía Open-Meteo):
// para cada candidata se muestrea el perfil del terreno entre la cámara y
// la cumbre y se compara el ángulo de la cumbre con el mayor ángulo del
// terreno intermedio. Si el terreno intermedio sobresale más, la cumbre
// queda tapada y no puede ser la de la foto. Verificado con el pack 3:
// el Midi d'Ossau se ve y el Pico Palas queda tapado tras su macizo.
//
// Dos lecciones del pack 4 (11-dic-2026):
// - Con 16 muestras y excluyendo el primer kilómetro, una cumbre a 1,7 km
//   (Aspe) quedaba casi sin muestras intermedias: ahora 32 muestras y
//   solo se excluyen los primeros y últimos 300 m del perfil.
// - En laderas empinadas la línea de visión roza la propia ladera y el
//   DEM se equivoca por decenas de metros (el Aspe de la foto 05 sale
//   tapado con margen -2,7° aunque la foto muestra la cumbre): una
//   candidata cercana y que sobresale muchísimo (≤5 km, ≥10° aparentes)
//   con margen negativo pequeño (> -3°) se da por visible. El error
//   de altitud del GPS del móvil ya es de decenas de metros, así que
//   un margen de -3° en ese caso no es prueba de que esté tapada.
async function anotarVisibilidad(pos, candidatas) {
  const MUESTRAS = 32;
  const MARGEN_MINIMO = -0.3;   // margen por el DEM en el caso general
  const MARGEN_LADERA = -3;     // tolerancia en laderas empinadas cercanas
  const puntos = [];
  for (const c of candidatas) {
    for (let i = 0; i <= MUESTRAS; i++) {
      puntos.push([pos.lat + (c.lat - pos.lat) * i / MUESTRAS,
                   pos.lon + (c.lon - pos.lon) * i / MUESTRAS]);
    }
  }
  let elevaciones = null;
  try {
    const respuesta = await fetch('/api/elevacion', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ puntos }),
      signal: AbortSignal.timeout(30000),
    });
    if (!respuesta.ok) throw new Error('servidor ' + respuesta.status);
    const datos = await respuesta.json();
    if (!Array.isArray(datos.elevaciones) || datos.elevaciones.length !== puntos.length) {
      throw new Error('Respuesta de elevación incompleta');
    }
    elevaciones = datos.elevaciones;
  } catch {
    // Respaldo directo a Open-Meteo (p. ej. desarrollo local sin serverless).
    elevaciones = [];
    for (let i = 0; i < puntos.length; i += 100) {
      const lote = puntos.slice(i, i + 100);
      const url = 'https://api.open-meteo.com/v1/elevation?latitude=' +
        lote.map(p => p[0].toFixed(5)).join(',') + '&longitude=' +
        lote.map(p => p[1].toFixed(5)).join(',');
      const respuesta = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!respuesta.ok) throw new Error('Open-Meteo ' + respuesta.status);
      const datos = await respuesta.json();
      elevaciones.push(...datos.elevation);
    }
  }
  candidatas.forEach((c, idx) => {
    if (!c.ele) return;
    const perfil = elevaciones.slice(idx * (MUESTRAS + 1), (idx + 1) * (MUESTRAS + 1));
    const altObs = (Number.isFinite(pos.altitud) ? pos.altitud : perfil[0]) + 2;
    const total = c.distanciaKm * 1000;
    const angulo = (ele, d) => Math.atan2(ele - altObs - (d * d) / (2 * 6371000), d) * 180 / Math.PI;
    const angCumbre = angulo(c.ele, total);
    let maxIntermedio = -90;
    for (let i = 1; i < MUESTRAS; i++) {
      const d = total * i / MUESTRAS;
      if (d < 300 || total - d < 300) continue; // extremos del perfil: la propia ladera y la cumbre
      maxIntermedio = Math.max(maxIntermedio, angulo(perfil[i], d));
    }
    c.margenRelieveDeg = Math.round((angCumbre - maxIntermedio) * 100) / 100;
    const cercanaYTorre = c.distanciaKm <= 5 && c.alturaAparenteDeg !== null &&
      c.alturaAparenteDeg >= 10;
    c.relieveDudoso = cercanaYTorre && c.margenRelieveDeg <= MARGEN_MINIMO &&
      c.margenRelieveDeg > MARGEN_LADERA;
    c.visibleRelieve = c.margenRelieveDeg > MARGEN_MINIMO || c.relieveDudoso;
  });
}

// Horizonte sintético: silueta del relieve que debería verse desde la
// posición y rumbo de la foto, muestreando el DEM en abanico. Se dibuja
// con las cumbres visibles etiquetadas y se manda al modelo como segunda
// imagen para que compare siluetas, no solo nombres.
async function generarHorizonte(pos, rumboCamara, candidatas) {
  if (rumboCamara === null || rumboCamara === undefined) return null;
  const params = new URLSearchParams({
    lat: pos.lat.toFixed(3), lon: pos.lon.toFixed(3),
    rumbo: Math.round(rumboCamara), ancho: Math.min(campoHorizontalDeg + 24, 124),
    ...(Number.isFinite(pos.altitud) ? { alt: Math.round(pos.altitud) } : {}),
  });
  const respuesta = await fetch('/api/horizonte?' + params,
    { signal: AbortSignal.timeout(30000) });
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) throw new Error(datos.error || ('servidor ' + respuesta.status));
  const { desplazamientos, angulos } = datos;
  const canvas = $('horizonte');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const maxAng = Math.max(4, ...angulos) * 1.15, minAng = -2;
  const x = d => (d + 52) / 104 * W;
  const y = a => H - (a - minAng) / (maxAng - minAng) * H;
  ctx.fillStyle = '#dcebf5'; ctx.fillRect(0, 0, W, H);
  ctx.beginPath(); ctx.moveTo(0, H);
  desplazamientos.forEach((d, i) => ctx.lineTo(x(d), y(angulos[i])));
  ctx.lineTo(W, H); ctx.closePath();
  ctx.fillStyle = '#33566b'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.setLineDash([5, 5]);
  ctx.beginPath(); ctx.moveTo(x(0), 0); ctx.lineTo(x(0), H); ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = '600 19px system-ui, sans-serif'; ctx.textAlign = 'center';
  const etiquetables = candidatas
    .filter(c => c.visibleRelieve !== false && c.diferenciaDeg !== null &&
      Math.abs(c.diferenciaDeg) <= 52 && c.alturaAparenteDeg !== null)
    .sort((a, b) => b.alturaAparenteDeg - a.alturaAparenteDeg).slice(0, 8)
    .sort((a, b) => a.diferenciaDeg - b.diferenciaDeg);
  const carriles = [];
  for (const c of etiquetables) {
    const cx = x(c.diferenciaDeg), cy = y(c.alturaAparenteDeg);
    ctx.fillStyle = '#ffb454';
    ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fill();
    const etiqueta = c.nombre.length > 24 ? c.nombre.slice(0, 23) + '…' : c.nombre;
    const ancho = ctx.measureText(etiqueta).width;
    const lx = Math.min(Math.max(cx, ancho / 2 + 4), W - ancho / 2 - 4);
    let carril = 0;
    while (carriles[carril] !== undefined && lx - ancho / 2 < carriles[carril] + 8) carril++;
    carriles[carril] = lx + ancho / 2;
    const ly = 24 + carril * 26;
    ctx.strokeStyle = 'rgba(16,35,28,.45)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, cy - 8); ctx.lineTo(lx, ly + 5); ctx.stroke();
    ctx.strokeStyle = 'rgba(220,235,245,.9)'; ctx.lineWidth = 4;
    ctx.strokeText(etiqueta, lx, ly);
    ctx.fillStyle = '#10231c';
    ctx.fillText(etiqueta, lx, ly);
  }
  $('figuraHorizonte').hidden = false;
  // Al modelo se le manda una copia pequeña (700×240): el horizonte es un
  // dibujo simple y a 1000×340 costaba ~900 tokens; la figura que se ve en
  // pantalla sigue a resolución completa.
  const copia = document.createElement('canvas');
  copia.width = 700; copia.height = 240;
  copia.getContext('2d').drawImage(canvas, 0, 0, 700, 240);
  return copia.toDataURL('image/jpeg', 0.82);
}

async function buscarCandidatas(pos, rumboCamara) {
  let cumbres = await consultarOverpass(pos, 60000);
  if (!cumbres) cumbres = await consultarOverpass(pos, 30000);
  let desdeCache = false;
  if (cumbres) {
    guardarCache(pos, cumbres);
  } else {
    cumbres = leerCache(pos);
    desdeCache = Boolean(cumbres);
  }
  if (!cumbres || !cumbres.length) cumbres = await cumbresLocales(pos);
  if (!cumbres || !cumbres.length) {
    throw new Error('OpenStreetMap está saturado ahora mismo y no tengo datos ' +
      'guardados de esta zona. Reinténtalo en un momento');
  }
  const candidatas = puntuarCandidatas(cumbres, pos, rumboCamara,
    { conoDeg: Math.round(campoHorizontalDeg / 2) + 12 }); // encuadre + margen de brújula
  try { await anotarVisibilidad(pos, candidatas); } catch { /* sin relieve: se sigue igual */ }
  candidatas.desdeCache = desdeCache;
  return candidatas;
}

/* ---------- Posición efectiva (manual o sensores) ---------- */
function posicionEfectiva() {
  const lat = parseFloat($('latManual').value), lon = parseFloat($('lonManual').value);
  const alt = parseFloat($('altManual').value), rum = parseFloat($('rumboManual').value);
  const pos = Number.isFinite(lat) && Number.isFinite(lon)
    ? { lat, lon, altitud: Number.isFinite(alt) ? alt : null, precision: null, manual: true }
    : posicion;
  const rumboFinal = Number.isFinite(rum) ? ((rum % 360) + 360) % 360 : (rumboFiable ? rumbo : null);
  return { pos, rumboFinal };
}

/* ---------- Resultado ---------- */
function pintarCandidatas(candidatas) {
  $('candidatas').innerHTML = candidatas.map(c =>
    `<li><strong>${c.nombre}</strong>${c.ele ? ` (${c.ele.toLocaleString('es-ES')} m)` : ''} — ` +
    `${c.distanciaKm.toLocaleString('es-ES')} km al ${cardinal(c.rumbo)} (${c.rumbo}°)` +
    `${c.diferenciaDeg !== null ? `, ${c.posicionFoto} en la foto` : ''}` +
    `${c.visibleRelieve === false ? ', tapada por el relieve' : ''}</li>`).join('')
    || '<li>Sin cumbres con nombre en 60 km a la redonda.</li>';
}

// Historia contrastada: resumen real de Wikipedia en español, buscando
// artículos con coordenadas cerca de la cumbre identificada y exigiendo
// parecido de título. Si no hay artículo fiable, no se inventa nada.
async function buscarHistoria(principal) {
  const normalizar = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/^(pico|pic|puig|pena|monte|mont|cerro|alto|punta|tuc|tuca|cap|muntanya) (de |del |d'|des |de la |de les )?/, '')
    .replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(p => p.length > 2);
  const palabras = new Set(normalizar(principal.nombre));
  const puntuar = titulo => {
    const suyas = normalizar(titulo);
    if (!suyas.length || !palabras.size) return 0;
    return suyas.filter(p => palabras.has(p)).length / Math.max(suyas.length, palabras.size);
  };
  const pedir = async params => {
    const url = 'https://es.wikipedia.org/w/api.php?origin=*&format=json&action=query&' +
      new URLSearchParams(params);
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!respuesta.ok) throw new Error('Wikipedia ' + respuesta.status);
    return respuesta.json();
  };
  const base = { prop: 'extracts|coordinates|info', exintro: '1', explaintext: '1',
                 exchars: '900', inprop: 'url' };
  let datos = await pedir({ ...base, generator: 'geosearch',
    ggscoord: `${principal.lat}|${principal.lon}`, ggsradius: '10000', ggslimit: '20' });
  let paginas = Object.values(datos.query?.pages || {});
  let mejor = paginas.map(p => ({ p, puntos: puntuar(p.title) }))
    .sort((a, b) => b.puntos - a.puntos)[0];
  if (!mejor || mejor.puntos < 0.5) {
    datos = await pedir({ ...base, generator: 'search', gsrsearch: principal.nombre, gsrlimit: '5' });
    paginas = Object.values(datos.query?.pages || {});
    mejor = paginas.map(p => {
      const coord = p.coordinates?.[0];
      const cerca = coord && distanciaM(principal, coord) <= 20000;
      return { p, puntos: cerca ? puntuar(p.title) : 0 };
    }).sort((a, b) => b.puntos - a.puntos)[0];
  }
  if (!mejor || mejor.puntos < 0.5 || !mejor.p.extract) return null;
  return { titulo: mejor.p.title, extracto: mejor.p.extract.trim(), url: mejor.p.fullurl };
}

function pintarResultado(r, candidatas) {
  $('resultado').hidden = false;
  pintarCandidatas(candidatas);
  const porNombre = new Map(candidatas.map(c => [c.nombre.toLowerCase(), c]));
  if (!r) return; // modo sin modelo: solo candidatas
  const principal = r.principal ? porNombre.get(String(r.principal).toLowerCase()) : null;
  $('tituloResultado').textContent = principal ? `🏔️ ${principal.nombre}` : 'No se puede asegurar qué monte es';
  const etiquetas = { seguro: '✅ Identificación segura', probable: '🟡 Identificación probable',
                      'no concluyente': '⚠️ No concluyente' };
  $('confianza').textContent = (etiquetas[r.confianza] || r.confianza || '') +
    (r.modelo ? ` · analizado con ${r.modelo}` : '');
  let html = '';
  if (principal) html += `<p>${principal.ele ? principal.ele.toLocaleString('es-ES') + ' m de altitud · ' : ''}` +
    `${principal.distanciaKm.toLocaleString('es-ES')} km al ${cardinal(principal.rumbo)}.</p>`;
  if (Array.isArray(r.visibles) && r.visibles.length)
    html += `<p><strong>También se ven</strong> (de izquierda a derecha): ${r.visibles.join(', ')}.</p>`;
  if (r.descripcion) html += `<p>${r.descripcion}</p>`;
  if (principal) html += '<p id="historiaWiki"><em>Buscando su historia en Wikipedia…</em></p>';
  if (r.explicacion) html += `<p><em>${r.explicacion}</em></p>`;
  $('cuerpoResultado').innerHTML = html;
  const actualizarTexto = () => {
    textoParaEscuchar = [$('tituloResultado').textContent, $('confianza').textContent,
      $('cuerpoResultado').innerText].join('. ');
    const enlace = $('compartirWhatsapp');
    if (enlace) enlace.href = 'https://wa.me/?text=' +
      encodeURIComponent(textoParaEscuchar + '\n\nIdentificado con Montes en foto: https://montes-en-foto.vercel.app/');
  };
  actualizarTexto();
  $('resultado').scrollIntoView({ behavior: 'smooth' });
  if (principal) {
    buscarHistoria(principal).then(historia => {
      const hueco = $('historiaWiki');
      if (!hueco) return;
      if (historia) {
        hueco.innerHTML = '';
        const texto = document.createElement('span');
        texto.textContent = historia.extracto + ' ';
        const enlace = document.createElement('a');
        enlace.href = historia.url; enlace.target = '_blank'; enlace.rel = 'noopener';
        enlace.textContent = `(${historia.titulo}, Wikipedia, CC BY-SA)`;
        hueco.append(texto, enlace);
      } else {
        hueco.innerHTML = '<em>Sin artículo fiable en Wikipedia para esta cumbre: no invento su historia.</em>';
      }
      actualizarTexto();
    }).catch(() => {
      const hueco = $('historiaWiki');
      if (hueco) hueco.innerHTML = '<em>No he podido consultar Wikipedia ahora mismo.</em>';
      actualizarTexto();
    });
  }
}

/* ---------- Flujo principal ---------- */
async function identificar() {
  const boton = $('identificar');
  const { pos, rumboFinal } = posicionEfectiva();
  if (!pos) { decir('Todavía no tengo tu posición. Espera al GPS o ajusta la posición a mano.'); return; }
  const foto = capturarFoto();
  if (!foto) { decir('No hay foto: activa la cámara o sube una imagen.'); return; }
  fotoPrevia.src = foto; fotoPrevia.hidden = false; video.hidden = true;
  $('otraFoto').hidden = false;
  boton.disabled = true;
  try {
    decir('Buscando cumbres candidatas en OpenStreetMap…');
    const candidatas = await buscarCandidatas(pos, rumboFinal);
    if (!candidatas.length) {
      decir('No he encontrado cumbres con nombre en esa dirección. Prueba girando un poco.');
      pintarResultado(null, candidatas);
      $('tituloResultado').textContent = 'Sin candidatas en esa dirección';
      $('confianza').textContent = '';
      $('cuerpoResultado').innerHTML = '';
      return;
    }
    decir('Dibujando el horizonte según el relieve…');
    let horizonte = null;
    try { horizonte = await generarHorizonte(pos, rumboFinal, candidatas); }
    catch (e) {
      horizonte = null;
      const figura = $('figuraHorizonte');
      if (figura) {
        figura.hidden = false;
        figura.querySelector('figcaption').textContent =
          'No se pudo dibujar el horizonte sintético: ' + e.message;
      }
    }
    decir(`Analizando la foto con ${candidatas.length} candidatas…` +
      (candidatas.desdeCache ? ' (cumbres guardadas de una visita anterior: OpenStreetMap no responde)' : ''));
    // La foto que se envía al modelo lleva las candidatas marcadas en su
    // posición según el rumbo y el encuadre; la vista previa sigue siendo
    // la original. Si el dibujo falla, se envía la foto sin anotar.
    let fotoParaModelo = foto;
    try { fotoParaModelo = await anotarFoto(foto, candidatas, campoHorizontalDeg); }
    catch { fotoParaModelo = foto; }
    const respuesta = await fetch('/api/identificar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ foto: fotoParaModelo, horizonte, posicion: pos, rumbo: rumboFinal,
                             hora: new Date().toISOString(), candidatas }),
    });
    const datos = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) {
      // Sin clave o modelo saturado: enseñamos igualmente la cartografía.
      pintarResultado(null, candidatas);
      $('tituloResultado').textContent = 'Cumbres posibles en esa dirección';
      $('confianza').textContent = datos.mensaje || 'El modelo no ha respondido.';
      $('cuerpoResultado').innerHTML =
        '<p>La foto no se ha podido analizar, pero estas son las cumbres que la cartografía ' +
        'sitúa delante de ti, ordenadas por lo que sobresalen en el horizonte.</p>';
      textoParaEscuchar = 'Cumbres posibles: ' + candidatas.slice(0, 5).map(c => c.nombre).join(', ');
      decir('');
      return;
    }
    pintarResultado(datos, candidatas);
    decir('');
  } catch (e) {
    decir('Algo ha fallado: ' + e.message + '. Revisa la conexión y reinténtalo.');
  } finally {
    boton.disabled = false;
  }
}

/* ---------- Arranque ---------- */
$('identificar').addEventListener('click', identificar);
$('activarBrujula').addEventListener('click', activarBrujula);
$('subirFoto').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  fotoSubida = await reducirImagen(file);
  fotoPrevia.src = fotoSubida; fotoPrevia.hidden = false; video.hidden = true;
  $('otraFoto').hidden = false;
  // Si la foto trae GPS/rumbo en el EXIF (típico de fotos del móvil), se
  // rellenan los campos manuales: mandan sobre el GPS/brújula actuales.
  let exif = null;
  try { exif = leerExif(await file.arrayBuffer()); } catch { exif = null; }
  if (exif) {
    $('latManual').value = exif.lat.toFixed(6);
    $('lonManual').value = exif.lon.toFixed(6);
    if (exif.altitud !== null) $('altManual').value = Math.round(exif.altitud);
    if (exif.rumbo !== null) $('rumboManual').value = Math.round(exif.rumbo);
    if (exif.campoHorizontalDeg) campoHorizontalDeg = exif.campoHorizontalDeg;
    // Las insignias reflejan lo que manda: la posición y el rumbo de la
    // foto, no los sensores del dispositivo (que pueden no estar activos).
    insigniaFoto = { gps: true, rumbo: exif.rumbo !== null };
    $('estadoGps').textContent = '📍 GPS de la foto';
    if (exif.rumbo !== null) {
      $('estadoBrujula').textContent =
        `🧭 Rumbo de la foto: ${cardinal(exif.rumbo)} (${Math.round(exif.rumbo)}°)`;
    }
    decir('Foto cargada con su posición GPS' +
      (exif.rumbo !== null ? ` y rumbo ${Math.round(exif.rumbo)}°` : '') +
      (exif.campoHorizontalDeg ? `, encuadre de ${exif.campoHorizontalDeg}°` : '') +
      ' leídos de la propia foto. Pulsa «Identificar montes».');
  } else {
    insigniaFoto = { gps: false, rumbo: false };
    $('estadoGps').textContent = '📍 Buscando GPS…';
    $('estadoBrujula').textContent = '🧭 Brújula sin activar';
    decir('Foto cargada, pero no trae posición GPS dentro. Ajusta la posición y el rumbo a mano antes de identificar, o se usarán los de este dispositivo.');
  }
});
$('otraFoto').addEventListener('click', () => {
  fotoSubida = null; fotoPrevia.hidden = true; video.hidden = false;
  $('otraFoto').hidden = true; $('resultado').hidden = true; decir('');
  insigniaFoto = { gps: false, rumbo: false };
  $('estadoGps').textContent = '📍 Buscando GPS…';
  $('estadoBrujula').textContent = '🧭 Brújula sin activar';
});
$('escuchar').addEventListener('click', () => {
  if (!textoParaEscuchar) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(textoParaEscuchar);
  u.lang = 'es-ES';
  speechSynthesis.speak(u);
});

let eventoInstalacion = null;
window.addEventListener('beforeinstallprompt', evento => {
  evento.preventDefault();
  eventoInstalacion = evento;
  $('instalar').hidden = false;
});
$('instalar').addEventListener('click', async () => {
  if (!eventoInstalacion) return;
  eventoInstalacion.prompt();
  await eventoInstalacion.userChoice;
  eventoInstalacion = null;
  $('instalar').hidden = true;
});

iniciarCamara();
iniciarGps();
if (typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission !== 'function') activarBrujula();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
