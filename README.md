# 🏔️ Montes en foto

Web app (PWA) en español, pensada para el móvil: apuntas la cámara a las
montañas, pulsas **«Identificar montes»** y te dice qué cumbres tienes
delante, cuál es la principal y un poco de su historia.

## Cómo acierta (y cuándo duda)

No se le pide al modelo de visión que adivine. La app cruza:

1. **La foto** (cámara trasera o una imagen subida).
2. **Tu GPS** en el instante de la captura.
3. **El rumbo de la brújula** del móvil, para saber hacia dónde miras.
4. **Cartografía**: busca cumbres con nombre en OpenStreetMap (Overpass,
   radio de 60 km), calcula distancia, rumbo, posición en la foto
   (izquierda/centro/derecha) y cuánto sobresale cada una sobre el horizonte.

Con eso construye una lista cerrada de candidatas y se la pasa, junto con la
foto, a **GLM-4.6V-Flash** de Z.ai, que debe elegir solo de esa lista y
declarar su confianza: *seguro*, *probable* o *no concluyente*. Si no está
claro, lo dice en vez de inventar. La respuesta incluye siempre la lista de
candidatas consideradas, para que puedas auditarla.

Alcance de esta primera versión: **España**.

## Despliegue en Vercel

1. Importa este repositorio en Vercel (sin framework: es HTML/CSS/JS vanilla
   más una función serverless en `api/identificar.js`).
2. Crea la variable de entorno **`ZAI_API_KEY`** (Production) con tu
   **Standard API Key** de Z.ai: https://z.ai/manage-apikey/apikey-list
   Ojo: debe ser la clave *Standard*, no la del GLM Coding Plan; no son
   intercambiables.
3. Despliega (o redespliega tras crear la variable: las variables solo se
   aplican al desplegar).

La clave vive solo en el servidor. Nunca va en el código ni llega al
navegador.

## Sin clave también sirve para probar

Si falta `ZAI_API_KEY`, la app muestra igualmente las cumbres candidatas que
la cartografía sitúa delante de ti. Así se pueden validar GPS, brújula y
candidatas sin modelo. Lo mismo ocurre si el modelo gratuito está saturado
(Z.ai devuelve 429): verás las candidatas y un aviso claro.

## Permisos y limitaciones honestas

- Necesita **HTTPS** para cámara, GPS y brújula (Vercel ya lo da).
- En iPhone, la brújula pide un toque en «Activar brújula» (permiso de
  orientación de iOS). Si el rumbo parece raro, calibra moviendo el móvil en
  forma de ocho; una funda magnética puede desviarlo.
- Sin rumbo fiable, la app considera cumbres en todas direcciones y la
  confianza baja: lo verás reflejado en la respuesta.
- OpenStreetMap no es perfecto: faltan cumbres, alguna altitud puede fallar y
  una montaña cercana puede tapar a otra más alta. Esta versión aún no
  comprueba la visibilidad con modelo digital del terreno (IGN); es el
  siguiente paso previsto.
- Al subir una foto hecha en otro sitio, usa «Ajustar posición o rumbo a
  mano» para decir dónde estabas y hacia dónde mirabas.
- GLM-4.6V-Flash figuraba como gratuito en los precios oficiales de Z.ai el
  11-dic-2026; puede cambiar y a veces se satura (429).

## Desarrollo local

```bash
npm test                 # pruebas de la lógica geográfica
python3 -m http.server   # sirve la app (la función /api no correrá así)
```

Para probar la función serverless en local, usa `vercel dev` con
`ZAI_API_KEY` en `.env.local` (nunca lo subas al repo).

Datos de cumbres: © colaboradores de OpenStreetMap (ODbL).

Respaldo de cumbres: si OpenStreetMap (Overpass) está saturado, la app usa `cumbres-es.json`, 9.413 montes de España de Wikidata (CC0).
