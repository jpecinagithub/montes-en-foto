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
foto, a un modelo de visión (Qwen3.8-27B en Groq; si falla, GLM-4.6V-Flash
en Z.ai; si también falla, GPT-4o mini por Vercel AI Gateway), que debe
elegir solo de esa lista y
declarar su confianza: *seguro*, *probable* o *no concluyente*. Si no está
claro, lo dice en vez de inventar. La respuesta incluye siempre la lista de
candidatas consideradas, para que puedas auditarla.

Alcance de esta primera versión: **España**.

## Despliegue en Vercel

1. Importa este repositorio en Vercel (sin framework: es HTML/CSS/JS vanilla
   más funciones serverless en `api/`).
2. Crea las variables de entorno (Production) de los modelos que quieras
   usar; la app usa solo los que tengan clave, en este orden:
   - **`GROQ_API_KEY`** — Qwen3.8-27B en Groq (nivel gratuito con límite
     diario de tokens).
   - **`ZAI_API_KEY`** — GLM-4.6V-Flash en Z.ai. Ojo: debe ser la clave
     *Standard*, no la del GLM Coding Plan; no son intercambiables.
   - **`AI_GATEWAY_API_KEY`** — GPT-4o mini por Vercel AI Gateway (último
     reserva).
   - **`AIHORDE_API_KEY`** — segunda opinión en AI Horde cuando el primer
     modelo no dice «seguro» o elige una colina de primer plano.
3. Despliega (o redespliega tras crear las variables: solo se aplican al
   desplegar).

Las claves viven solo en el servidor. Nunca van en el código ni llegan al
navegador. Las funciones llevan límite por IP y comprobación de origen
(`api/_limite.js`) para que nadie queme el presupuesto de los modelos
llamando a la API en bucle.

## Sin clave también sirve para probar

Si faltan las claves de los modelos, la app muestra igualmente las cumbres candidatas que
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
  una montaña cercana puede tapar a otra más alta. La visibilidad se
  comprueba con el modelo digital del terreno (MDT fino del IGN en España,
  Copernicus vía Open-Meteo fuera), pero el relieve también se equivoca en
  laderas empinadas.
- Al subir una foto hecha en otro sitio, usa «Ajustar posición o rumbo a
  mano» para decir dónde estabas y hacia dónde mirabas.
- GLM-4.6V-Flash figuraba como gratuito en los precios oficiales de Z.ai el
  11-dic-2026; puede cambiar y a veces se satura (429).
- **Privacidad**: la foto y la posición se envían al modelo de IA que
  responda (y, en segunda opinión, a un voluntario de AI Horde). La app no
  guarda fotos ni ubicaciones.

## Desarrollo local

```bash
npm test                 # pruebas de la lógica geográfica
python3 -m http.server   # sirve la app (la función /api no correrá así)
```

Para probar la función serverless en local, usa `vercel dev` con
las claves en `.env.local` (nunca lo subas al repo).

Datos de cumbres: © colaboradores de OpenStreetMap (ODbL). Relieve: MDT del
IGN y Copernicus DEM vía Open-Meteo. Historia: Wikipedia (CC BY-SA).

Respaldo de cumbres: si OpenStreetMap (Overpass) está saturado, la app usa `cumbres-es.json`, 9.413 montes de España de Wikidata (CC0).
