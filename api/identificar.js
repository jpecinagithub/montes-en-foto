// Función serverless (Vercel): recibe foto + GPS + rumbo + candidatas y
// pregunta a los modelos con visión en orden: Qwen3.8-27B en Groq (nivel
// gratuito, rápido; verificado el 11-dic-2026 que acierta el Naranjo de
// Bulnes donde Kervyn falló), GLM-4.6V-Flash (Z.ai, gratuito pero a menudo
// saturado) y GPT-4o mini por Vercel AI Gateway como último reserva
// (5 $ de crédito recurrente al mes en el plan gratuito; sustituye a
// Kervyn-Pro, cuya alpha cierra el 14-dic-2026). Solo se usan los que
// tengan clave en el entorno. Las claves viven SOLO en variables de entorno.

import { proteger } from './_limite.js';

export const maxDuration = 120;

const PROVEEDORES = [
  { nombre: 'Qwen3.8-27B (Groq)', endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    modelo: 'qwen/qwen3.8-27b', variable: 'GROQ_API_KEY' },
  { nombre: 'GLM-4.6V-Flash', endpoint: 'https://api.z.ai/api/paas/v4/chat/completions',
    modelo: 'glm-4.6v-flash', variable: 'ZAI_API_KEY' },
  { nombre: 'GPT-4o mini (Vercel AI Gateway)', endpoint: 'https://ai-gateway.vercel.sh/v1/chat/completions',
    modelo: 'openai/gpt-4o-mini', variable: 'AI_GATEWAY_API_KEY' },
];

// Segunda opinión: Qwen3.8-Flash-Next en AI Horde (voluntarios, gratuito).
// Acertó el Maigmó donde Groq fluctúa (11-dic-2026), pero tarda ~1 min en
// cola: solo se consulta si el primer modelo no dice «seguro» o si salta la
// salvaguarda de primer plano (ver handler).
const SEGUNDA_OPINION = { nombre: 'Qwen3.8-Flash-Next (AI Horde)',
  endpoint: 'https://oai.aihorde.net/v1/chat/completions',
  modelo: 'Qwen/Qwen3.8-Flash-Next', variable: 'AIHORDE_API_KEY', timeoutMs: 100000 };

function prompt(datos) {
  const { posicion, rumbo, hora, candidatas } = datos;
  const lista = candidatas.map((c, i) =>
    `${i + 1}. ${c.nombre}${c.ele ? `, ${c.ele} m` : ', altitud desconocida'}, ` +
    `${c.distanciaKm} km, rumbo ${c.rumbo}°` +
    (c.diferenciaDeg !== null && c.diferenciaDeg !== undefined
      ? `, ${Math.abs(c.diferenciaDeg)}° a la ${c.diferenciaDeg < 0 ? 'izquierda' : 'derecha'} del centro (${c.posicionFoto})`
      : '') +
    (c.alturaAparenteDeg !== null && c.alturaAparenteDeg !== undefined
      ? `, sobresale ${c.alturaAparenteDeg}° sobre el horizonte` : '') +
    (c.visibleRelieve === false
      ? ', TAPADA por el terreno intermedio según el modelo de relieve: no puede verse en la foto'
      : c.visibleRelieve === true ? ', visible según el modelo de relieve' : '') +
    (c.primerPlano
      ? ', COLINA DE PRIMER PLANO: mucho más baja y cercana que la cumbre dominante del cono; no la elijas principal si detrás domina un macizo mayor'
      : '') +
    (c.dominanteCercana
      ? ', CUMBRE DOMINANTE CERCANA: la que más sobresale cerca del centro; si la foto muestra un macizo grande en el centro, es ella salvo que esté tapada por el relieve'
      : '')
  ).join('\n');
  return `Eres un experto en montañas de España. Te doy una foto hecha desde ` +
    `${posicion.lat.toFixed(5)}, ${posicion.lon.toFixed(5)}` +
    (posicion.altitud ? ` a ${Math.round(posicion.altitud)} m de altitud` : '') +
    (rumbo !== null && rumbo !== undefined ? `, mirando hacia el rumbo ${Math.round(rumbo)}°` : ', sin rumbo de brújula fiable') +
    (hora ? `, el ${hora}` : '') + `.\n\n` +
    `Estas son las ÚNICAS cumbres con nombre que la cartografía (OpenStreetMap) sitúa delante, ` +
    `ordenadas por lo que sobresalen en el horizonte:\n${lista}\n\n` +
    `Reglas estrictas:\n` +
    `- Elige la montaña principal SOLO de esa lista, escribiendo su nombre exactamente igual. Nunca inventes un nombre fuera de la lista.\n` +
    `- La principal es la que DOMINA el centro de la foto por su silueta y tamaño aparente, no necesariamente la más alta de la lista ni la más cercana: una cumbre altísima a un lado del encuadre es secundaria, y una aguja inconfundible en el centro manda aunque otra la supere en altitud.\n` +
    `- La foto lleva marcadas las candidatas: cada nombre está escrito en la parte superior, en la posición que le corresponde según el rumbo y el encuadre, con una línea vertical discontinua hasta el cuarto superior de la imagen. La marca del centro es la del rumbo de la cámara: la cumbre principal es la que domina el centro de la foto, y su marca es la que cae sobre la silueta que manda en el centro.\n` +
    `- Una candidata marcada como TAPADA por el relieve no puede ser ni la principal ni una visible, aunque su rumbo coincida con el centro: el terreno intermedio la oculta.\n` +
    (datos.horizonte
      ? `- La segunda imagen es el horizonte sintético: la silueta del relieve que debería verse desde ese punto y rumbo, con las cumbres visibles etiquetadas y el centro marcado con línea discontinua. Compara la silueta de la foto con ese perfil para decidir.\n`
      : '') +
    `- Una colina baja en primer plano no es la principal si detrás domina un macizo mucho mayor: la principal es el monte que manda en la foto, no el accidente más cercano al centro geométrico.\n` +
    `- Una cumbre lejana a más de 20 km no puede ser la principal si hay una CUMBRE DOMINANTE CERCANA visible en el centro: el macizo grande del centro manda sobre la cumbre lejana en el mismo rumbo.\n` +
    `- Ten en cuenta la posición en la foto (izquierda/centro/derecha), la distancia y cuánto sobresale cada una.\n` +
    `- Si la foto no permite decidir, o ninguna candidata encaja con lo que se ve, di "no concluyente" y deja la principal a null. Es mejor dudar que inventar.\n` +
    `- No inventes altitudes ni distancias: usa solo las de la lista.\n` +
    `- Deja la historia SIEMPRE vacía: la app la trae de Wikipedia, no la escribas tú.\n` +
    `- Responde en español, con cercanía, como un montañero que conoce la zona.\n\n` +
    `Responde SOLO con un objeto JSON válido, sin texto fuera, con esta forma:\n` +
    `{"principal": "nombre exacto o null", "visibles": ["otros nombres de la lista, de izquierda a derecha en la foto"], ` +
    `"confianza": "seguro|probable|no concluyente", "descripcion": "qué se ve y cómo es la montaña principal, 2-4 frases", ` +
    `"historia": "historia o curiosidades breves, o cadena vacía", ` +
    `"explicacion": "por qué crees que es esa: silueta, posición, nieve, crestas… 1-2 frases"}`;
}

function extraerJson(texto) {
  if (!texto) return null;
  const limpio = texto.replace(/```(?:json)?/gi, '').trim();
  const inicio = limpio.indexOf('{'), fin = limpio.lastIndexOf('}');
  if (inicio < 0 || fin <= inicio) return null;
  try { return JSON.parse(limpio.slice(inicio, fin + 1)); } catch { return null; }
}

function validar(r, candidatas) {
  const nombres = new Map(candidatas.map(c => [c.nombre.toLowerCase(), c.nombre]));
  const principal = r?.principal ? nombres.get(String(r.principal).toLowerCase()) ?? null : null;
  const visibles = Array.isArray(r?.visibles)
    ? r.visibles.map(v => nombres.get(String(v).toLowerCase())).filter(v => v && v !== principal)
    : [];
  let confianza = ['seguro', 'probable', 'no concluyente'].includes(r?.confianza)
    ? r.confianza : 'probable';
  if (!principal) confianza = 'no concluyente';
  const texto = v => typeof v === 'string' ? v.slice(0, 2000) : '';
  return { principal, visibles: [...new Set(visibles)].slice(0, 8), confianza,
           descripcion: texto(r?.descripcion), historia: texto(r?.historia),
           explicacion: texto(r?.explicacion) };
}

async function preguntar(proveedor, clave, datos) {
  const respuesta = await fetch(proveedor.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${clave}`,
               'Accept-Language': 'es-ES,es',
               // Sin User-Agent de SDK, Cloudflare bloquea api.groq.com (1010).
               'User-Agent': 'Groq/Python 1.0.0' },
    body: JSON.stringify({
      model: proveedor.modelo, temperature: 0.2, max_tokens: 800, stream: false,
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: datos.foto } },
        ...(datos.horizonte
          ? [{ type: 'image_url', image_url: { url: datos.horizonte } }] : []),
        { type: 'text', text: prompt(datos) },
      ]}],
    }),
    signal: AbortSignal.timeout(proveedor.timeoutMs || 45000),
  });
  if (!respuesta.ok) {
    const error = new Error(`${proveedor.nombre} respondió ${respuesta.status}`);
    error.estado = respuesta.status;
    throw error;
  }
  const cuerpo = await respuesta.json();
  const contenido = cuerpo?.choices?.[0]?.message?.content;
  const parsed = extraerJson(typeof contenido === 'string' ? contenido : '');
  if (!parsed) throw new Error(`${proveedor.nombre} no devolvió JSON interpretable`);
  return parsed;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ mensaje: 'Método no permitido.' });
  // Antiabuso: esta llamada gasta el presupuesto de los modelos.
  if (proteger(req, res, { clave: 'identificar', maxHora: 15, maxDia: 40, comprobarOrigen: true })) return;
  const disponibles = PROVEEDORES
    .map(p => ({ ...p, clave: process.env[p.variable] }))
    .filter(p => p.clave);
  if (!disponibles.length) {
    return res.status(503).json({
      codigo: 'SIN_CLAVE',
      mensaje: 'Falta la clave de un modelo en el servidor: la foto no se ha analizado, ' +
               'pero las candidatas cartográficas sí son reales.',
    });
  }
  const datos = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { foto, posicion, candidatas } = datos;
  if (!foto || !posicion || !Array.isArray(candidatas) || !candidatas.length) {
    return res.status(400).json({ mensaje: 'Faltan la foto, la posición o las candidatas.' });
  }
  // La app envía la foto a 960 px (~200 KB) y el horizonte pequeño: nada
  // legítimo se acerca a estos topes, que cortan payloads abusivos.
  if (typeof foto !== 'string' || foto.length > 1_600_000 ||
      (datos.horizonte && String(datos.horizonte).length > 1_600_000) ||
      candidatas.length > 40) {
    return res.status(413).json({ codigo: 'DEMASIADO_GRANDE',
      mensaje: 'La foto es demasiado grande para analizarla. Prueba con una imagen más pequeña.' });
  }
  let ultimoError = null;
  for (const proveedor of disponibles) {
    try {
      const parsed = await preguntar(proveedor, proveedor.clave, datos);
      const resultado = { ...validar(parsed, candidatas), modelo: proveedor.nombre };
      const claveHorde = process.env[SEGUNDA_OPINION.variable] || '0000000000'; // anónima si no hay clave
      // Salvaguarda de primer plano: si el modelo elige como principal una
      // colina marcada COLINA DE PRIMER PLANO, su «seguro» no se acepta sin
      // segunda opinión, aunque lo diga con total confianza. Pasó dos veces
      // con el Maigmó: GPT-4o mini (11-dic-2026) y Groq (12-dic-2026)
      // eligieron Bec del Águila «seguro» y la segunda opinión ni saltó.
      const candidataPrincipal = candidatas.find(c => resultado.principal &&
        c.nombre.toLowerCase() === resultado.principal.toLowerCase());
      const sospechosaPrimerPlano = !!candidataPrincipal?.primerPlano;
      if ((resultado.confianza !== 'seguro' || sospechosaPrimerPlano) && claveHorde) {
        let segundaObtenida = false;
        try {
          const segunda = validar(await preguntar(SEGUNDA_OPINION, claveHorde, datos), candidatas);
          segundaObtenida = !!segunda.principal;
          if (segunda.principal && resultado.principal &&
              segunda.principal.toLowerCase() === resultado.principal.toLowerCase()) {
            resultado.confianza = 'seguro';
            resultado.explicacion = (resultado.explicacion + ' ').trim() +
              ` Segunda opinión de ${SEGUNDA_OPINION.nombre}: coincide.`;
          } else if (segunda.principal) {
            // Discrepan: desempata un tercer modelo (GLM o el gateway) y manda
            // la mayoría de dos contra uno.
            let tercera = null, nombreTercera = null;
            for (const otro of disponibles) {
              if (otro.nombre === proveedor.nombre) continue;
              try {
                tercera = validar(await preguntar(otro, otro.clave, datos), candidatas);
                nombreTercera = otro.nombre;
                if (tercera.principal) break;
              } catch { /* saturado: se prueba el siguiente */ }
            }
            const igual = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();
            if (tercera && igual(tercera.principal, segunda.principal)) {
              Object.assign(resultado, segunda, { modelo: SEGUNDA_OPINION.nombre });
              resultado.confianza = 'probable';
              resultado.explicacion = (resultado.explicacion + ' ').trim() +
                ` Desempate: ${nombreTercera} coincide con la segunda opinión` +
                ` frente a ${proveedor.nombre}, que creía otra cosa.`;
            } else if (tercera && igual(tercera.principal, resultado.principal)) {
              resultado.confianza = 'probable';
              resultado.explicacion = (resultado.explicacion + ' ').trim() +
                ` Segunda opinión (${SEGUNDA_OPINION.nombre}) discrepaba` +
                ` (${segunda.principal}), pero el desempate de ${nombreTercera} coincide con esta.`;
            } else {
              resultado.confianza = 'no concluyente';
              resultado.explicacion = (resultado.explicacion + ' ').trim() +
                ` Ojo: la segunda opinión (${SEGUNDA_OPINION.nombre}) cree que es ${segunda.principal}` +
                (tercera?.principal ? ` y el desempate (${nombreTercera}) dice ${tercera.principal}: sin mayoría.` : '.');
            }
          }
          resultado.segundaOpinion = segunda.principal;
        } catch { /* sin voluntarios o cola larga: se queda la primera opinión */ }
        if (sospechosaPrimerPlano && !segundaObtenida) {
          // Sin segunda opinión que lo respalde, una colina de primer plano
          // elegida como principal no puede darse por segura.
          if (resultado.confianza === 'seguro') resultado.confianza = 'probable';
          resultado.explicacion = (resultado.explicacion + ' ').trim() +
            ' Salvaguarda: la principal es una colina de primer plano y no se' +
            ' pudo obtener segunda opinión, así que no se da por segura.';
        }
      }
      return res.status(200).json(resultado);
    } catch (e) {
      ultimoError = e; // saturado o caído: se prueba el siguiente proveedor
    }
  }
  if (ultimoError?.estado === 429) {
    return res.status(429).json({
      codigo: 'SATURADO',
      mensaje: 'El modelo gratuito está saturado ahora mismo. Espera un poco y reinténtalo; ' +
               'mientras tanto, estas son las candidatas cartográficas.',
    });
  }
  return res.status(502).json({ mensaje: 'Ningún modelo ha respondido. Reinténtalo en un momento.' });
}
