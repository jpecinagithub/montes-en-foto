// Protección antiabuso de las funciones serverless, sin servicios externos:
// límite por IP en memoria de la instancia (best effort: se reinicia en
// frío y cada instancia cuenta por su lado, pero frena el abuso casual y
// los bucles) y comprobación de origen en las peticiones POST.
// El objetivo principal es que nadie queme el presupuesto gratuito de los
// modelos (Groq: ~42 identificaciones/día) llamando a la API en bucle.

const cubos = new Map(); // clave -> {hora: [timestamps], dia: [timestamps]}

function ipDe(req) {
  const reenviada = req.headers?.['x-forwarded-for'];
  if (typeof reenviada === 'string' && reenviada) return reenviada.split(',')[0].trim();
  return req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'desconocida';
}

// La app llama a su propia API desde el mismo origen. Si el navegador
// declara un origen distinto del Host, es otra web usando nuestras claves.
function origenAjeno(req) {
  const origen = req.headers?.origin || req.headers?.referer;
  if (!origen) return false; // sin origen declarado: manda el límite por IP
  try {
    return new URL(origen).host !== req.headers?.host;
  } catch {
    return true;
  }
}

// Devuelve true si la petición queda bloqueada (y ya ha respondido).
export function proteger(req, res, { clave, maxHora, maxDia, comprobarOrigen = false }) {
  if (comprobarOrigen && origenAjeno(req)) {
    res.status(403).json({ codigo: 'ORIGEN_NO_PERMITIDO',
      mensaje: 'Esta API solo responde a la propia app Montes en foto.' });
    return true;
  }
  const ahora = Date.now();
  const id = `${clave}:${ipDe(req)}`;
  let cubo = cubos.get(id);
  if (!cubo) { cubo = { hora: [], dia: [] }; cubos.set(id, cubo); }
  cubo.hora = cubo.hora.filter(t => ahora - t < 3600_000);
  cubo.dia = cubo.dia.filter(t => ahora - t < 86400_000);
  if (cubo.hora.length >= maxHora || cubo.dia.length >= maxDia) {
    const esperaSeg = cubo.hora.length >= maxHora
      ? Math.ceil((3600_000 - (ahora - cubo.hora[0])) / 1000)
      : Math.ceil((86400_000 - (ahora - cubo.dia[0])) / 1000);
    res.setHeader('Retry-After', String(esperaSeg));
    res.status(429).json({ codigo: 'LIMITE_ALCANZADO',
      mensaje: 'Has hecho muchas identificaciones seguidas y el servicio ' +
               'gratuito tiene un límite. Espera un rato y vuelve a intentarlo.' });
    return true;
  }
  cubo.hora.push(ahora);
  cubo.dia.push(ahora);
  if (cubos.size > 5000) { // poda burda para que el mapa no crezca sin fin
    for (const [k, v] of cubos) if (!v.dia.length) cubos.delete(k);
  }
  return false;
}
