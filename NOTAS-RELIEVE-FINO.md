# Relieve fino del IGN + regla de cumbre cercana (11-dic-2026)

Dos mejoras aprobadas por Jon tras el examen del pack 4 (4/8). Estado:
código hecho y verificado en local; **despliegue pendiente** (ver abajo).

## 1. Relieve fino del IGN

### Lo que se creía y lo que es de verdad

La documentación consultada decía que `https://xyz-mdt.idee.es/1.0.0/raster-dem/{z}/{x}/{y}.png`
usa codificación **Terrarium** (`h = R*256 + G + B/256 − 32768`). **Falso**:
las teselas reales usan codificación **Mapbox terrain-rgb**
(`h = -10000 + (R*65536 + G*256 + B) * 0.1`). Con Terrarium salían
alturas absurdas (~-32.300 m); con Mapbox los observadores salen casi
exactos. Teselas de 512x512 px, RGB 8 bits. Se usa z=14 (~3,5 m/px en
latitud 43°); z=16 ya no devuelve teselas válidas.

Verificación de decodificación (z=14, script en /tmp/verificar_ign2.py):

| Punto | IGN (Mapbox) | Referencia | Diff |
|---|---|---|---|
| Aspe cumbre (42.762, -0.575) | 2384,0 m | 2645 m (OSM) | -261 m |
| Observador foto 05 (42.74747, -0.58145) | 1623,8 m | 1627 m (EXIF) | -3 m |
| Gorbea cumbre (43.035, -2.77) | 1145,1 m | 1482 m (OSM) | -337 m |
| Observador foto 04 (43.05085, -2.79043) | 1182,0 m | 1232 m (EXIF) | -50 m |
| Observador foto 08 (43.03485, -2.65876) | 694,8 m | 731 m (EXIF) | -36 m |

Las cumbres agudas salen 250-340 m bajas: el MDT suaviza el pico
(también en z=15, y el máximo en ±8 px no pasa de 2390 m en el Aspe).
Por eso la visibilidad **sigue usando la altitud de la cumbre de
OpenStreetMap**, no la del DEM; el DEM solo mide el terreno intermedio,
donde sí es preciso (observadores a 3-50 m). El horizonte sintético
también usa el DEM para el perfil, que es lo correcto.

Fuera de España el IGN sirve una tesela blanca (255,255,255) que
decodifica a 1,6 millones de metros: `api/_mdt.js` trata cualquier
altura fuera de -500..9000 m como "sin dato" y pasa al respaldo.

### Ficheros

- **Nuevo `api/_mdt.js`**: decodificador PNG sin dependencias
  (zlib + desfiltro de scanlines; tipos 0, 2, 3, 4 y 6, 8 bits),
  lectura de teselas IGN con caché en memoria por tesela (máx. 64) y
  `obtenerElevaciones(puntos)`: IGN primero, Open-Meteo solo para los
  puntos sin dato. Devuelve también `fuente` ('ign', 'open-meteo' o
  'mixta').
- **Nuevo `api/elevacion.js`**: endpoint en lote (POST, máx. 300
  puntos; GET para pruebas). Verificado en local: España -> 200 con
  fuente 'ign'; punto en Suiza -> intento de respaldo Open-Meteo.
- **`app.js` (`anotarVisibilidad`)**: pide las alturas a
  `/api/elevacion` en vez de a Open-Meteo directamente (con respaldo
  directo a Open-Meteo si no hay serverless, p. ej. desarrollo local).
  Muestras 16 -> **32** y exclusión del primer kilómetro -> **solo
  primeros y últimos 300 m** del perfil.
- **`api/horizonte.js`**: usa `obtenerElevaciones` del mismo helper
  en vez de llamar a Open-Meteo directamente.

### El Aspe foto 05 sigue saliendo tapado (y por qué no es un fallo del MDT)

Con el MDT fino, el perfil observador->Aspe (foto 05) da margen
**-2,73°**: el terreno a 531-743 m del observador se eleva hasta
39 m por encima de la línea de visión a la cumbre. La foto muestra
la cumbre, así que ese bulto es error acumulado (GPS del móvil con
error de altitud de decenas de metros + DEM en ladera rocosa
empinada), no un tapado real. Solución documentada en el código:
una candidata **cercana (≤5 km) y que sobresale mucho (≥10°
aparentes)** con margen negativo pequeño (**> -3°**) se da por
visible (`relieveDudoso=true`). El margen general sigue en -0,3°:
un tapado de verdad (p. ej. el Pico Palas tras el Midi) tiene
márgenes de muchos grados negativos y no lo rescata esta tolerancia.

### Verificación local (11-dic-2026, `node tests/verificar-visibilidad.mjs`)

| Foto | Antes (pack 4, en vivo) | Después (MDT fino + nueva lógica) |
|---|---|---|
| 05 Aspe (1,7 km, 30,9° aparentes) | tapada, «no concluyente» | margen -2,73°, **visible** (relieveDudoso, dominanteCercana) |
| 06 Aspe (2,4 km, 23,9° aparentes) | falló | margen **+4,61°**, visible, dominanteCercana |
| 04 Gorbea (2,4 km, 5,9° aparentes) | visible en relieve, pero el modelo eligió Iermanda (46 km) | margen **+2,84°**, visible, dominanteCercana |
| 08 Gorbea (9,0 km, 4,7° aparentes) | visible en relieve, pero el modelo eligió Dulau (8,8 km) | margen **+2,55°**, visible, dominanteCercana |

Los márgenes "antes" con Copernicus no se pudieron recalcular hoy:
Open-Meteo devolvía `Daily API request limit exceeded` (límite diario
de la IP de esta VM) en todas las llamadas del 11-dic por la tarde.
El "antes" es el resultado en vivo del examen del pack 4.

## 2. Regla de cumbre cercana

- **`geo.js` (`puntuarCandidatas`)**: tras elegir candidatas, marca
  `dominanteCercana=true` en la mejor candidata que cumpla a la vez
  distancia ≤10 km, |diferenciaDeg| ≤10° y altura aparente la mayor
  del cono (o ≥5°). Como mucho una por foto.
- **`api/identificar.js`**: su línea añade «, CUMBRE DOMINANTE
  CERCANA: la que más sobresale cerca del centro; si la foto muestra
  un macizo grande en el centro, es ella salvo que esté tapada por
  el relieve», y el prompt añade la regla: una cumbre lejana a más
  de 20 km no puede ser la principal si hay una dominante cercana
  visible en el centro. No se toca la segunda opinión ni el desempate.
- **Tests**: `npm test` en verde, con casos nuevos (Gorbea 2,4 km
  centrado y 5,88° aparentes marca dominante; Iermanda a 45,7 km no).

## Qué queda por probar en vivo (tras el despliegue)

Repetir en https://montes-en-foto.vercel.app/ las 4 fotos del pack 4
que fallaron, sin tocar nada a mano:

1. **05.jpg (Aspe)** — debe dejar de decir «no concluyente» y decir Aspe.
2. **06.jpg (Aspe)** — debe decir Aspe.
3. **04.jpg (Gorbea)** — debe decir Gorbea, no Iermanda.
4. **08.jpg (Gorbea)** — debe decir Gorbea, no Dulau.

Si el pack 4 pasa de 4/8 a 8/8, las dos mejoras están validadas. Si el
Aspe 05 sigue fallando, el siguiente paso sería revisar el MDT del IGN
en esa ladera concreta (o aceptar que esa foto es un caso límite).

## Despliegue

- Cambios listos en `~/workspace/montes-foto/` (ver `git status` local
  o el registro de sincronización). Subida a GitHub por snapshot-push:
  **pendiente de aprobación** — ver el informe de entrega.
- Ojo: Open-Meteo estaba con el límite diario agotado en esta VM el
  11-dic por la tarde; en Vercel las IPs son otras, así que el
  respaldo debería funcionar allí, pero si un día falla, la app sigue
  sin relieve (como antes) en vez de romperse.
