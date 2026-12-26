// Ingresos que quedan a medias cuando se corta la red: no se informan como fracaso ni dejan jugadores fantasma.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import * as sdk from 'firebase/database';
import { cargarReglas } from './cargar-reglas.js';
import { abrir, cerrarTodo, cliente, espera, guardado } from './ayudas.js';

const pausa = (ms) => new Promise((r) => { setTimeout(r, ms); });
const pendiente = async (promesa) => {
  try { await promesa; } catch (e) { assert.equal(e.tipo, 'pendiente'); return e; }
  throw new Error('se esperaba un ingreso pendiente');
};

/** Cliente cuya red se corta justo antes de escribir: la orden queda en cola en el teléfono. */
async function sinSalida() {
  const c = await cliente({ limiteMs: 700, sdkSala: { set: (...a) => { sdk.goOffline(c.db); return sdk.set(...a); } } });
  return c;
}

/** Intermediario que puede callar las respuestas del servidor: la orden llega, pero la confirmación se pierde. */
const intermediarios = [];
async function intermediario() {
  const m = { mudo: false, pares: new Set() };
  intermediarios.push(m);
  const servidor = net.createServer((entrada) => {
    const salida = net.connect(9000, '127.0.0.1');
    const par = [entrada, salida];
    m.pares.add(par);
    entrada.pipe(salida);
    // El emulador indica a qué dirección seguir hablando: se mantiene la del intermediario (mismo largo).
    salida.on('data', (d) => { if (!m.mudo) entrada.write(Buffer.from(d.toString('latin1').replaceAll('127.0.0.1:9000', `127.0.0.1:${m.puerto}`), 'latin1')); });
    for (const s of par) s.on('error', () => {}).on('close', () => { par.forEach((x) => x.destroy()); m.pares.delete(par); });
  });
  m.puerto = 9300 + intermediarios.length;
  await new Promise((r, no) => { servidor.on('error', no).listen(m.puerto, '127.0.0.1', r); });
  m.cortar = () => { for (const par of m.pares) par.forEach((s) => s.destroy()); };
  m.cerrar = () => { m.cortar(); servidor.close(); };
  return m;
}
/** Cliente que deja de recibir confirmaciones en cuanto escribe. */
async function sinConfirmacion() {
  const m = await intermediario();
  const c = await cliente({ puerto: m.puerto, limiteMs: 700, sdkSala: { set: (...a) => { m.mudo = true; return sdk.set(...a); } } });
  c.volver = () => { m.mudo = false; m.cortar(); };
  c.cortar = m.cortar;
  return c;
}

let ana;
before(async () => { await cargarReglas(); ana = await cliente(); });
after(async () => { intermediarios.forEach((m) => m.cerrar()); await cerrarTodo(); });

test('unirse: la orden no sale; al volver la red se confirma sola', async () => {
  const codigo = await ana.api.crear('Ana');
  const beto = await sinSalida();
  let anotado = null;
  const e = await pendiente(beto.api.unirse(codigo, 'Beto', (c) => { anotado = c; }));
  assert.equal(e.codigo, codigo);
  assert.equal(anotado, codigo);
  assert.equal(await guardado(`${codigo}/players/${beto.uid}`), null);
  sdk.goOnline(beto.db);
  assert.equal(await e.resultado, codigo);
  assert.equal((await guardado(`${codigo}/players/${beto.uid}`)).online, true);
  assert.equal(await beto.api.retomar(codigo), true);
});

test('unirse: cancelar mientras está pendiente no deja a la persona en la sala', async () => {
  const codigo = await ana.api.crear('Ana');
  const beto = await sinSalida();
  const e = await pendiente(beto.api.unirse(codigo, 'Beto'));
  const cancelada = e.cancelar();
  sdk.goOnline(beto.db);
  await cancelada;
  const j = await guardado(`${codigo}/players/${beto.uid}`);
  assert.equal(j.left, true);
  assert.equal(j.online, false);
  assert.equal(await beto.api.retomar(codigo), false);
});

test('unirse: la confirmación se pierde; se reconcilia al reconectar, sin duplicados', async () => {
  const codigo = await ana.api.crear('Ana');
  const beto = await sinConfirmacion();
  const e = await pendiente(beto.api.unirse(codigo, 'Beto'));
  // El servidor sí lo inscribió: informar un fracaso aquí era el error.
  assert.equal((await guardado(`${codigo}/players/${beto.uid}`)).online, true);
  beto.volver();
  assert.equal(await e.resultado, codigo);
  const v = abrir(beto, codigo);
  await espera(() => v.sala?.players[beto.uid].online);
  assert.equal(Object.keys(await guardado(`${codigo}/players`)).length, 2);
  v.s.detener();
});

test('unirse: si la persona desaparece antes de abrir la sala, no queda «En línea»', async () => {
  const codigo = await ana.api.crear('Ana');
  const beto = await sinConfirmacion();
  await pendiente(beto.api.unirse(codigo, 'Beto'));
  assert.equal((await guardado(`${codigo}/players/${beto.uid}`)).online, true);
  sdk.goOffline(beto.db); // cierra la app sin volver
  beto.cortar();
  await espera(async () => (await guardado(`${codigo}/players/${beto.uid}`)).online === false);
});

test('unirse: si cerraron la sala mientras tanto, el error definitivo lo dice', async () => {
  const codigo = await ana.api.crear('Ana');
  const beto = await sinSalida();
  const e = await pendiente(beto.api.unirse(codigo, 'Beto'));
  await ana.set(codigo, null);
  sdk.goOnline(beto.db);
  await assert.rejects(e.resultado, (x) => x.tipo === 'cerrada');
  assert.equal(await guardado(codigo), null);
});

test('crear: la confirmación se pierde y el reenvío choca con la propia sala: se reconoce como propia', async () => {
  const beto = await sinConfirmacion();
  const e = await pendiente(beto.api.crear('Beto'));
  assert.equal((await guardado(`${e.codigo}/meta`)).host, beto.uid);
  beto.volver();
  assert.equal(await e.resultado, e.codigo);
  assert.equal((await guardado(`${e.codigo}/meta`)).host, beto.uid);
});

test('crear: cancelar mientras está pendiente no deja una sala huérfana', async () => {
  for (const beto of [await sinSalida(), await sinConfirmacion()]) {
    const e = await pendiente(beto.api.crear('Beto'));
    const cancelada = e.cancelar();
    if (beto.volver) beto.volver(); else sdk.goOnline(beto.db);
    await cancelada;
    assert.equal(await guardado(e.codigo), null);
  }
});

test('crear: si otra persona tomó el código durante el corte, no se pisa y se prueba otro', async () => {
  const beto = await cliente({ limiteMs: 700, sdkSala: { set: (...a) => { if (!beto.cortado) { beto.cortado = true; sdk.goOffline(beto.db); } return sdk.set(...a); } } });
  const codigos = ['TMDAA', 'TMDAB'];
  const e = await pendiente(beto.api.crear('Beto', () => codigos.shift()));
  await ana.api.crear('Ana', () => 'TMDAA');
  sdk.goOnline(beto.db);
  assert.equal(await e.resultado, 'TMDAB');
  assert.equal((await guardado('TMDAA/meta')).host, ana.uid);
});

test('si no se alcanzó a escribir nada, el fracaso es definitivo y no aparece nadie después', async () => {
  const codigo = await ana.api.crear('Ana');
  const beto = await cliente({ limiteMs: 300 });
  sdk.goOffline(beto.db);
  await assert.rejects(beto.api.unirse(codigo, 'Beto'), (e) => e.tipo === 'sin-red');
  sdk.goOnline(beto.db);
  await pausa(1500);
  assert.equal(await guardado(`${codigo}/players/${beto.uid}`), null);
});

test('salir sin red: la salida se aplica al reconectar', async () => {
  const codigo = await ana.api.crear('Ana');
  const beto = await cliente({ limiteMs: 300 });
  await beto.api.unirse(codigo, 'Beto');
  const v = abrir(beto, codigo);
  await espera(() => v.sala);
  sdk.goOffline(beto.db);
  await assert.rejects(v.s.salir(), (e) => e.tipo === 'sin-red');
  sdk.goOnline(beto.db);
  await espera(async () => (await guardado(`${codigo}/players/${beto.uid}`)).left === true);
  await pausa(300);
  assert.equal((await guardado(`${codigo}/players/${beto.uid}`)).online, false);
});
