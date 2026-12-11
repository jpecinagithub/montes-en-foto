import assert from 'node:assert';
import { distanciaM, rumboDeg, diferenciaAngular, puntuarCandidatas } from '../geo.js';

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
console.log('OK geo:', candidatas.map(c => `${c.nombre} ${c.distanciaKm}km rumbo ${c.rumbo}° aparente ${c.alturaAparenteDeg}°`).join(' | '));
