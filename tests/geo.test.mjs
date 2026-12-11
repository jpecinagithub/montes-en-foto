import assert from 'node:assert';
import { distanciaM, rumboDeg, diferenciaAngular, posicionXEnFoto, puntuarCandidatas } from '../geo.js';

// Logroño -> San Lorenzo (2.271 m): ~52 km hacia el suroeste.
const logroño = { lat: 42.466, lon: -2.445, altitud: 380 };
const sanLorenzo = { nombre: 'San Lorenzo', lat: 42.222, lon: -2.991, ele: 2271 };
const d = distanciaM(logroño, sanLorenzo) / 1000;
assert.ok(d > 48 && d < 56, `distancia inesperada: ${d}`);
const r = rumboDeg(logroño, sanLorenzo);
assert.ok(r > 225 && r < 250, `rumbo inesperado: ${r}`);
assert.equal(Math.round(diferenciaAngular(350, 10)), 20);
assert.equal(Math.round(diferenciaAngular(10, 350)), -20);

// Mirando al suroeste, el San Lorenzo debe ganar a una colina cercana y baja,
// y una cumbre a la espalda debe quedar fuera del cono.
const candidatas = puntuarCandidatas([
  sanLorenzo,
  { nombre: 'Colina cercana', lat: 42.40, lon: -2.55, ele: 700 },
  { nombre: 'A la espalda', lat: 42.70, lon: -2.20, ele: 1500 },
], logroño, Math.round(r));
assert.equal(candidatas[0].nombre, 'San Lorenzo');
assert.ok(!candidatas.some(c => c.nombre === 'A la espalda'));
assert.equal(candidatas[0].posicionFoto, 'centro');
// Cumbre dominante cercana (pack 4): el Gorbea a 2,4 km, centrado y con
// 5,8° aparentes, debe marcarse aunque haya una cumbre más alta lejos
// (Iermanda a 46 km, 1° aparente) en el mismo rumbo.
const desdeGatzarrieta = { lat: 43.05085, lon: -2.79043, altitud: 1232 };
const gorbea = { nombre: 'Gorbea', lat: 43.035, lon: -2.77, ele: 1482 };
const iermanda = { nombre: 'Iermanda', lat: 42.68, lon: -2.55, ele: 1100 };
const conDominante = puntuarCandidatas([gorbea, iermanda], desdeGatzarrieta, 137);
const g = conDominante.find(c => c.nombre === 'Gorbea');
assert.ok(g?.dominanteCercana, 'Gorbea debería ser dominante cercana');
assert.ok(!conDominante.find(c => c.nombre === 'Iermanda')?.dominanteCercana,
  'Iermanda (46 km) no debe ser dominante cercana');
// Sin cumbre cercana centrada que sobresalga, no se marca ninguna.
const sinDominante = puntuarCandidatas([
  { nombre: 'Lejana', lat: 42.68, lon: -2.55, ele: 1100 },
], desdeGatzarrieta, 137);
assert.ok(!sinDominante.some(c => c.dominanteCercana), 'Sin cercana centrada no hay dominante');
console.log('OK dominante cercana:', conDominante.map(c => `${c.nombre} ${c.distanciaKm}km aparente ${c.alturaAparenteDeg}° dominante=${!!c.dominanteCercana}`).join(' | '));

// Posición x de la marca de una candidata en la foto anotada (ancho 1280,
// encuadre 75°): diferencia 0 -> centro exacto; diferencia = encuadre/2 ->
// borde; fuera del cono -> no se dibuja (null).
assert.equal(posicionXEnFoto(0, 1280, 75), 640);
assert.equal(posicionXEnFoto(37.5, 1280, 75), 1280);
assert.equal(posicionXEnFoto(-37.5, 1280, 75), 0);
assert.equal(posicionXEnFoto(18.75, 1280, 75), 960);
assert.equal(posicionXEnFoto(-18.75, 1280, 75), 320);
assert.equal(posicionXEnFoto(40, 1280, 75), null);
assert.equal(posicionXEnFoto(-50, 1280, 75), null);
assert.equal(posicionXEnFoto(null, 1280, 75), null);
assert.equal(posicionXEnFoto(0, 1280, null), null);
console.log('OK posicionXEnFoto');

console.log('OK geo:', candidatas.map(c => `${c.nombre} ${c.distanciaKm}km rumbo ${c.rumbo}° aparente ${c.alturaAparenteDeg}°`).join(' | '));
