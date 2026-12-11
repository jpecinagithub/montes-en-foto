# Montes en foto — especificación inicial

Fecha: 11-dic-2026
Estado: **primera versión construida el 11-dic-2026** (PWA vanilla + `api/identificar.js` para Vercel, candidatas OSM/Overpass con espejo, modo sin clave que muestra candidatas, lectura por voz). Verificado: tests de geografía (Logroño→San Lorenzo), función sin clave devuelve 503 SIN_CLAVE, app servida en local con cámara/GPS simulados sin errores de consola y captura móvil. Overpass devolvió datos reales en una llamada y luego se saturó (502); la llamada con imagen a Z.ai sigue pendiente por el 429 de saturación. Pendiente de Jon: crear `ZAI_API_KEY` en Vercel para que la app desplegada analice fotos. Fase 0 original: Modelo elegido por Jon el 11-dic-2026: **GLM-4.6V-Flash** de Z.ai (gratuito según la página oficial de precios consultada ese día; código de modelo previsto: `glm-4.6v-flash`). Jon creó y guardó la **Standard API Key** por el canal seguro el 11-dic-2026; conector `custom.z-ai` creado. La primera llamada real devolvió HTTP 429 código 1305 por saturación del modelo, así que la verificación con imagen queda pendiente de reintento posterior.

## Objetivo

Web app móvil muy sencilla: abrir, encuadrar, pulsar un botón y recibir qué montañas se ven, cuál es la principal y una descripción breve con historia y datos verificables.

La identificación no debe depender solo del modelo de visión. La foto se combina con posición, orientación y cartografía para reducir alucinaciones.

## Flujo de uso

1. La app pide cámara, ubicación y orientación del móvil.
2. Muestra la cámara a pantalla completa y un único botón grande: «Identificar montes».
3. Al pulsar, captura en el mismo instante:
   - foto;
   - latitud, longitud, precisión GPS y altitud si el móvil la ofrece;
   - rumbo de la cámara (brújula) y su fiabilidad;
   - hora;
   - ángulo de visión estimado de la cámara cuando pueda obtenerse.
4. Busca cumbres candidatas alrededor y calcula para cada una distancia, rumbo desde Jon, diferencia angular respecto al centro de la foto y altura aparente.
5. Descarta candidatas fuera del encuadre o probablemente tapadas por relieve intermedio.
6. Envía al modelo de visión la foto junto con una lista cerrada y ordenada de candidatas. El modelo debe elegir entre ellas o declarar incertidumbre; no inventar nombres fuera de la lista salvo que lo marque expresamente como no verificado.
7. Devuelve:
   - montaña principal;
   - otras cumbres visibles, de izquierda a derecha;
   - confianza y motivo;
   - altitud, distancia y rumbo;
   - descripción e historia breve;
   - fuentes de los datos duros.

También debe permitir subir una foto ya hecha. En ese caso se usan GPS y rumbo del EXIF si existen; si no, la app pide tocar la ubicación en un mapa y marcar la dirección, o baja explícitamente el nivel de confianza.

## Arquitectura propuesta

### Cliente

- PWA responsive, pensada primero para el móvil de Jon.
- `getUserMedia` para cámara trasera.
- Geolocation API para GPS.
- DeviceOrientation para brújula, con calibración y aviso si el rumbo es inestable.
- Captura y compresión de imagen antes de enviarla.
- Resultado en texto grande y legible; opción posterior de lectura por voz.

### Datos geográficos

- OpenStreetMap/Overpass: cumbres con nombre (`natural=peak`, `name`, `ele`) y elementos cercanos útiles (collados, refugios, pueblos, ríos, carreteras) para dar contexto.
- Modelo digital del terreno para comprobar visibilidad y generar el perfil del horizonte:
  - España: MDT del IGN/CNIG (MDT05/MDT25 y servicios IDEE) como fuente preferente.
  - Fuera de España o como respaldo: Copernicus DEM GLO-90 mediante Open-Meteo Elevation API.
- Wikipedia/Wikidata solo para enriquecer historia y contexto de una cumbre ya identificada, mostrando fuente. No deben decidir la identificación.

### Servidor intermediario

- Función serverless propia (como en Ojos IA) para que la API key nunca viaje en el código público.
- Recibe foto + metadatos + candidatas, construye el prompt, llama al modelo y valida la respuesta estructurada.
- La clave se guarda como variable de entorno del servidor.
- Registro mínimo de diagnóstico: candidatas, puntuaciones, respuesta y confianza, sin conservar fotos salvo que Jon active un modo de depuración.

## Método de identificación

Puntuación previa al modelo, por candidata:

- cercanía angular al centro del encuadre;
- altura aparente sobre el horizonte;
- distancia;
- prominencia/altitud;
- visibilidad según el relieve intermedio;
- concordancia visual que después evalúa el modelo: silueta, nieve, crestas, valles y posición relativa izquierda-derecha.

La respuesta debe distinguir tres niveles:

- **Seguro**: geometría y foto coinciden.
- **Probable**: hay una candidata dominante, pero falta rumbo fiable o la foto es ambigua.
- **No concluyente**: se muestran las candidatas y qué dato falta; no se afirma un nombre.

## Contrato de salida del modelo

JSON estructurado con: `principal`, `visibles[]` (nombre, posición en la foto, confianza), `confianza_global`, `explicacion_visual`, `historia_breve`, `datos` y `incertidumbres[]`.

Reglas del prompt:

- Elegir solo entre candidatas verificadas.
- No inventar altitudes, distancias ni hechos históricos.
- Si la principal no está clara, decirlo.
- Separar observación («se ve una cresta nevada») de identificación («corresponde a…»).
- Historia breve y solo si hay fuente o conocimiento contrastable; si no, omitirla.

## Validación

Antes de darla por buena, probarla con fotos conocidas de Jon en lugares identificados (La Rioja, Pirineos y otros tresmiles que ha subido), incluyendo casos difíciles: cumbres alineadas, niebla parcial, zoom, foto subida sin EXIF y brújula desviada.

Criterio de aceptación inicial: en fotos claras con GPS y rumbo, la principal debe acertar de forma consistente y, cuando dude, debe declararlo en vez de inventar.

## Decisiones pendientes de Jon

1. Proveedor y modelo exactos; API key por tarjeta segura/variable de entorno, nunca pegada en el chat ni en el código.
2. Alcance inicial decidido por Jon el 11-dic-2026: **España primero**.
3. Lectura en voz alta: incluida en la primera versión (botón «Escuchar el resultado»).
