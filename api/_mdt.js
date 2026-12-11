// Relieve fino del IGN para España (MDT por teselas XYZ) con respaldo a
// Open-Meteo (Copernicus DEM, ~90 m) fuera de España o si el IGN falla.
//
// Hallazgo verificado el 11-dic-2026: la documentación que se consultó
// decía codificación Terrarium, pero las teselas reales usan la
// codificación Mapbox terrain-rgb:
//   h = -10000 + (R*65536 + G*256 + B) * 0.1   (metros)
// Comprobado en z=14: el observador de la foto 05 del pack 4 (Aspe) sale
// a 1623,8 m frente a 1627 m del EXIF, y el de la foto 04 (Gorbea) a
// 1182 m frente a 1232 m del EXIF. Las cumbres agudas salen 250-340 m
// bajas (el MDT suaviza el pico: Aspe 2384 m frente a 2645 m reales,
// Gorbea 1145 m frente a 1482 m): por eso la visibilidad sigue usando
// la altitud de la cumbre de OpenStreetMap, no la del DEM; el DEM solo
// mide el terreno intermedio. Teselas de 512x512 px; z=14 (~3,5 m/px
// en latitud 43°) es suficiente y z=16 ya no devuelve teselas válidas.

import { inflateSync } from 'node:zlib';

const IGN_Z = 14;
const IGN_URL = (z, x, y) => `https://xyz-mdt.idee.es/1.0.0/raster-dem/${z}/${x}/${y}.png`;

// Caché en memoria por tesela (una instancia serverless la reutiliza
// entre llamadas mientras esté caliente). Acotada para no crecer sin fin.
const cacheTeselas = new Map();
const MAX_TESELAS_CACHE = 64;

function tileXY(lat, lon, z) {
  const n = 2 ** z;
  const xf = (lon + 180) / 360 * n;
  const yf = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
  return { x: Math.floor(xf), y: Math.floor(yf), fx: xf - Math.floor(xf), fy: yf - Math.floor(yf) };
}

// Decodificador PNG mínimo, sin dependencias: 8 bits, tipos de color
// 0 (gris), 2 (RGB), 3 (paleta), 4 (gris+alfa) y 6 (RGBA). Las teselas
// del IGN son RGB 8 bits, 512x512.
function decodificarPng(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('No es PNG');
  let pos = 8, ancho = 0, alto = 0, profundidad = 8, tipoColor = 2, entrelazado = 0;
  const idat = [], paleta = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), tipo = buf.toString('ascii', pos + 4, pos + 8);
    const datos = buf.subarray(pos + 8, pos + 8 + len);
    if (tipo === 'IHDR') {
      ancho = datos.readUInt32BE(0); alto = datos.readUInt32BE(4);
      profundidad = datos[8]; tipoColor = datos[9]; entrelazado = datos[12];
    } else if (tipo === 'IDAT') {
      idat.push(datos);
    } else if (tipo === 'PLTE') {
      for (let i = 0; i + 2 < datos.length; i += 3) paleta.push([datos[i], datos[i + 1], datos[i + 2]]);
    } else if (tipo === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (!ancho || !alto) throw new Error('PNG sin IHDR');
  if (entrelazado) throw new Error('PNG entrelazado no soportado');
  if (profundidad !== 8) throw new Error('PNG de ' + profundidad + ' bits no soportado');
  const canales = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[tipoColor];
  if (!canales) throw new Error('PNG tipo de color ' + tipoColor + ' no soportado');
  const crudo = inflateSync(Buffer.concat(idat));
  const paso = ancho * canales;
  const pixeles = new Float32Array(ancho * alto);
  let anterior = Buffer.alloc(paso);
  for (let y = 0; y < alto; y++) {
    const filtro = crudo[y * (paso + 1)];
    const linea = crudo.subarray(y * (paso + 1) + 1, (y + 1) * (paso + 1));
    const recon = Buffer.alloc(paso);
    for (let i = 0; i < paso; i++) {
      const a = i >= canales ? recon[i - canales] : 0;
      const b = anterior[i];
      const c = i >= canales ? anterior[i - canales] : 0;
      const v = linea[i];
      let pred;
      if (filtro === 0) pred = 0;
      else if (filtro === 1) pred = a;
      else if (filtro === 2) pred = b;
      else if (filtro === 3) pred = (a + b) >> 1;
      else if (filtro === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error('Filtro PNG ' + filtro + ' no soportado');
      recon[i] = (v + pred) & 0xff;
    }
    anterior = recon;
    for (let x = 0; x < ancho; x++) {
      let r, g, b;
      if (tipoColor === 2 || tipoColor === 6) {
        r = recon[x * canales]; g = recon[x * canales + 1]; b = recon[x * canales + 2];
      } else if (tipoColor === 3) {
        [r, g, b] = paleta[recon[x]] || [0, 0, 0];
      } else {
        r = g = b = recon[x * canales];
      }
      pixeles[y * ancho + x] = -10000 + (r * 65536 + g * 256 + b) * 0.1;
    }
  }
  return { ancho, alto, pixeles };
}

async function teselaIGN(z, x, y) {
  const clave = `${z}/${x}/${y}`;
  if (cacheTeselas.has(clave)) return cacheTeselas.get(clave);
  const promesa = (async () => {
    const respuesta = await fetch(IGN_URL(z, x, y), {
      headers: { 'User-Agent': 'montes-en-foto/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!respuesta.ok) throw new Error('IGN ' + respuesta.status);
    const buf = Buffer.from(await respuesta.arrayBuffer());
    return decodificarPng(buf);
  })();
  if (cacheTeselas.size >= MAX_TESELAS_CACHE) cacheTeselas.clear();
  cacheTeselas.set(clave, promesa);
  return promesa;
}

async function alturaIGN(lat, lon) {
  const { x, y, fx, fy } = tileXY(lat, lon, IGN_Z);
  const tesela = await teselaIGN(IGN_Z, x, y);
  const px = Math.min(Math.floor(fx * tesela.ancho), tesela.ancho - 1);
  const py = Math.min(Math.floor(fy * tesela.alto), tesela.alto - 1);
  const h = tesela.pixeles[py * tesela.ancho + px];
  // Sin dato: píxel (0,0,0) -> -10000, y fuera de España el IGN sirve
  // una tesela blanca (255,255,255) que decodifica a 1,6 millones de
  // metros. Cualquier altura fuera de rango es "sin dato" y pasa al
  // respaldo de Open-Meteo.
  if (h === null || h < -500 || h > 9000) return null;
  return Math.round(h * 10) / 10;
}

async function alturasOpenMeteo(puntos) {
  const valores = [];
  for (let i = 0; i < puntos.length; i += 100) {
    const lote = puntos.slice(i, i + 100);
    const url = 'https://api.open-meteo.com/v1/elevation?latitude=' +
      lote.map(p => p[0].toFixed(5)).join(',') + '&longitude=' +
      lote.map(p => p[1].toFixed(5)).join(',');
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!respuesta.ok) throw new Error('Open-Meteo ' + respuesta.status);
    valores.push(...(await respuesta.json()).elevation);
  }
  return valores.map(v => (typeof v === 'number' ? v : null));
}

// Devuelve las alturas de los puntos, probando el MDT fino del IGN
// primero y Open-Meteo solo para los puntos que el IGN no cubre.
// `fuente` dice qué se usó de verdad: 'ign', 'open-meteo' o 'mixta'.
export async function obtenerElevaciones(puntos) {
  const valores = new Array(puntos.length).fill(null);
  const pendientes = [];
  const resultados = await Promise.all(puntos.map(async (p, i) => {
    try { return await alturaIGN(p[0], p[1]); } catch { return null; }
  }));
  resultados.forEach((v, i) => {
    if (v !== null) valores[i] = v;
    else pendientes.push(i);
  });
  let fuente = 'ign';
  if (pendientes.length) {
    const respaldo = await alturasOpenMeteo(pendientes.map(i => puntos[i]));
    respaldo.forEach((v, k) => { valores[pendientes[k]] = v; });
    fuente = pendientes.length === puntos.length ? 'open-meteo' : 'mixta';
  }
  if (valores.some(v => v === null || v === undefined)) {
    throw new Error('Sin altura para algunos puntos ni con el IGN ni con Open-Meteo');
  }
  return { elevaciones: valores, fuente };
}
