// Lector EXIF mínimo (JPEG): GPS y rumbo de la foto, sin dependencias.
// Devuelve {lat, lon, altitud, rumbo} con lo que encuentre, o null.

export function leerExif(buffer) {
  const v = new DataView(buffer);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null; // no es JPEG
  let offset = 2;
  while (offset + 4 <= v.byteLength) {
    const marcador = v.getUint16(offset);
    if ((marcador & 0xff00) !== 0xff00) return null;
    const longitud = v.getUint16(offset + 2);
    if (marcador === 0xffe1 && longitud > 8 &&
        v.getUint32(offset + 4) === 0x45786966) { // "Exif"
      return leerTiff(v, offset + 10);
    }
    offset += 2 + longitud;
  }
  return null;
}

function leerTiff(v, base) {
  const orden = v.getUint16(base);
  const le = orden === 0x4949; // "II" little-endian; "MM" big-endian
  if (!le && orden !== 0x4d4d) return null;
  const u16 = o => v.getUint16(base + o, le);
  const u32 = o => v.getUint32(base + o, le);
  const i32 = o => v.getInt32(base + o, le);

  const TAMANO = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  function valores(entrada) {
    const tipo = u16(entrada + 2);
    const cuenta = u32(entrada + 4);
    const tam = (TAMANO[tipo] || 1) * cuenta;
    const donde = tam <= 4 ? entrada + 8 : u32(entrada + 8);
    const salida = [];
    for (let i = 0; i < cuenta; i++) {
      const o = donde + i * (TAMANO[tipo] || 1);
      if (tipo === 2) salida.push(String.fromCharCode(v.getUint8(base + o)));
      else if (tipo === 3) salida.push(u16(o));
      else if (tipo === 4) salida.push(u32(o));
      else if (tipo === 5) { const d = u32(o + 4); salida.push(d ? u32(o) / d : 0); }
      else if (tipo === 9) salida.push(i32(o));
      else if (tipo === 10) { const d = i32(o + 4); salida.push(d ? i32(o) / d : 0); }
      else salida.push(v.getUint8(base + o));
    }
    return tipo === 2 ? salida.join('').replace(/\0.*$/, '') : salida;
  }

  function leerIfd(offsetIfd) {
    const entradas = {};
    if (!offsetIfd || base + offsetIfd + 2 > v.byteLength) return entradas;
    const n = u16(offsetIfd);
    for (let i = 0; i < n; i++) {
      const entrada = offsetIfd + 2 + i * 12;
      if (base + entrada + 12 > v.byteLength) break;
      entradas[u16(entrada)] = valores(entrada);
    }
    return entradas;
  }

  const ifd0 = leerIfd(u32(4));
  const exif = leerIfd(Array.isArray(ifd0[0x8769]) ? ifd0[0x8769][0] : 0);
  const gps = leerIfd(Array.isArray(ifd0[0x8825]) ? ifd0[0x8825][0] : 0);
  if (!Object.keys(gps).length) return null;

  const grados = a => Array.isArray(a) && a.length >= 3
    ? a[0] + a[1] / 60 + a[2] / 3600 : null;
  let lat = grados(gps[2]);
  let lon = grados(gps[4]);
  if (lat === null || lon === null) return null;
  if (String(gps[1]).startsWith('S')) lat = -lat;
  if (String(gps[3]).startsWith('W')) lon = -lon;
  let altitud = Array.isArray(gps[6]) ? gps[6][0] : null;
  if (altitud !== null && Array.isArray(gps[5]) && gps[5][0] === 1) altitud = -altitud;
  const rumbo = Array.isArray(gps[17]) ? gps[17][0] : null; // GPSImgDirection
  // Encuadre: focal equivalente a 35 mm y dimensiones -> campo horizontal.
  const focal35 = Array.isArray(exif[0xa405]) ? exif[0xa405][0] : null;
  const anchoPx = Array.isArray(exif[0xa002]) ? exif[0xa002][0] : null;
  const altoPx = Array.isArray(exif[0xa003]) ? exif[0xa003][0] : null;
  let campoHorizontalDeg = null;
  if (Number.isFinite(focal35) && focal35 >= 10 && focal35 <= 300) {
    const sensorMm = (anchoPx && altoPx && altoPx > anchoPx) ? 24 : 36;
    campoHorizontalDeg = Math.round(2 * Math.atan(sensorMm / (2 * focal35)) * 180 / Math.PI);
  }
  return {
    lat, lon,
    altitud: Number.isFinite(altitud) ? altitud : null,
    rumbo: Number.isFinite(rumbo) ? ((rumbo % 360) + 360) % 360 : null,
    focal35: Number.isFinite(focal35) ? focal35 : null,
    campoHorizontalDeg,
  };
}
