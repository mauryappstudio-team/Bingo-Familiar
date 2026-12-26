// Reglas y capa de sala contra los emuladores, con clientes de Firebase independientes.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInAnonymously } from 'firebase/auth';
import * as sdk from 'firebase/database';
import { crearCliente } from '../js/sala.js';
import { FIGURAS_INICIALES, figura, generarCarton, listaCantados } from '../js/nucleo.js';

import { NS, cargarReglas } from './cargar-reglas.js';

const apps = [];
let serie = 0;

async function cliente({ conAuth = true } = {}) {
  const app = initializeApp({ apiKey: 'x', projectId: 'demo-bingo-familiar', databaseURL: `http://127.0.0.1:9000?ns=${NS}` }, `c${serie++}`);
  apps.push(app);
  const db = sdk.getDatabase(app);
  let uid = 'nadie';
  if (conAuth) {
    const auth = getAuth(app);
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    uid = (await signInAnonymously(auth)).user.uid;
  }
  const en = (r) => sdk.ref(db, `rooms/${r}`);
  return {
    uid, db, en, api: crearCliente({ sdk, db, uid }),
    set: (r, v) => sdk.set(en(r), v),
    update: (r, v) => sdk.update(en(r), v),
    get: async (r) => (await sdk.get(en(r))).val(),
  };
}
/** Escritura de administrador, solo para preparar escenarios en el emulador. */
async function admin(ruta, valor) {
  const r = await fetch(`http://127.0.0.1:9000/rooms/${ruta}.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(valor) });
  assert.equal(r.status, 200);
}
const niega = (p) => assert.rejects(p, (e) => /permission|permiso/i.test(`${e.code} ${e.message} ${e.tipo}`));
const espera = async (f, ms = 5000) => {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > fin) throw new Error('tiempo agotado');
    await new Promise((r) => { setTimeout(r, 25); });
  }
};
function abrir(c, codigo) {
  const v = { sala: null, salida: null };
  v.s = c.api.abrir(codigo, { alCambiar: (x) => { v.sala = x; }, alSalir: (e) => { v.salida = e; } });
  return v;
}

let ana; let beto; let extra;
before(async () => {
  await cargarReglas();
  [ana, beto, extra] = await Promise.all([cliente(), cliente(), cliente()]); });
after(async () => { await Promise.all(apps.map((a) => deleteApp(a))); });

test('sin autenticación no se lee ni se escribe (reproduce el error del sitio publicado)', async () => {
  const anon = await cliente({ conAuth: false });
  await niega(anon.set('ABCDE/players/x', { name: 'x', balance: 1, online: true }));
  await niega(anon.get('ABCDE/meta'));
  await assert.rejects(anon.api.crear('Ana'), (e) => e.tipo === 'permiso');
});

test('no se pueden listar salas ni leer una sin pertenecer', async () => {
  const codigo = await ana.api.crear('Ana');
  await niega(extra.get(''));
  await niega(extra.get(codigo));
  assert.equal((await extra.get(`${codigo}/meta`)).host, ana.uid);
});

test('un código ocupado no se pisa: se prueba otro', async () => {
  const codigos = ['CHQUE', 'CHQUE', 'LBREE'];
  assert.equal(await ana.api.crear('Ana', () => codigos.shift()), 'CHQUE');
  assert.equal(await beto.api.crear('Beto', () => codigos.shift()), 'LBREE');
  assert.equal((await beto.get('CHQUE/meta')).host, ana.uid);
  await niega(beto.set('CHQUE', { meta: { host: beto.uid, createdAt: sdk.serverTimestamp(), state: 'lobby', round: 1, figs: FIGURAS_INICIALES }, players: { [beto.uid]: { name: 'B', joinedAt: 1, lastSeen: 1, online: true } } }));
});

test('un código vencido se puede reutilizar', async () => {
  await ana.api.crear('Ana', () => 'VENCE');
  await admin('VENCE/meta/createdAt', Date.now() - 25 * 3600e3);
  await assert.rejects(beto.api.unirse('VENCE', 'Beto'), (e) => e.tipo === 'vencida');
  assert.equal(await beto.api.crear('Beto', () => 'VENCE'), 'VENCE');
});

test('sala inexistente se distingue de un error de red', async () => {
  await assert.rejects(beto.api.unirse('ZZZZZ', 'Beto'), (e) => e.tipo === 'no-existe');
});

test('sin red: el error es de conexión, no de permiso', async () => {
  const c = await cliente();
  sdk.goOffline(c.db);
  const api = crearCliente({ sdk, db: c.db, uid: c.uid, limiteMs: 300 });
  await assert.rejects(api.crear('Sin red'), (e) => e.tipo === 'sin-red');
});

test('partida completa entre dos clientes, con intentos de trampa', async () => {
  const codigo = await ana.api.crear('Ana');
  await beto.api.unirse(codigo, 'Beto');
  const a = abrir(ana, codigo);
  const b = abrir(beto, codigo);
  await espera(() => a.sala?.players?.[beto.uid] && b.sala);

  // cartones
  const cartonB = generarCarton();
  await a.s.guardarCarton();
  await b.s.guardarCarton(cartonB);
  await b.s.guardarCarton(cartonB); // aún se puede cambiar
  await niega(beto.set(`${codigo}/cards/r1/${ana.uid}`, generarCarton()));
  await niega(beto.set(`${codigo}/cards/r1/${beto.uid}`, { ...cartonB, c0: cartonB.c1 }));
  await niega(beto.set(`${codigo}/cards/r1/${beto.uid}`, { ...cartonB, c0: 70 }));
  await niega(beto.set(`${codigo}/cards/r2/${beto.uid}`, cartonB));

  // solo el anfitrión controla la partida
  await niega(beto.update(`${codigo}/meta`, { state: 'playing' }));
  await niega(beto.set(`${codigo}/meta/host`, beto.uid));
  await niega(beto.set(`${codigo}/removed/${ana.uid}`, true));
  await niega(beto.set(`${codigo}/players/${ana.uid}/name`, 'Otra'));
  await niega(beto.set(`${codigo}/saldo`, 5000));
  await niega(beto.set(`${codigo}/players/${beto.uid}/balance`, 5000));
  await niega(ana.update(codigo, { 'calls/r1/n5': 1, last: { n: 'n5', r: 'r1', seq: 1, at: sdk.serverTimestamp() } })); // aún en espera
  await a.s.iniciar();
  await espera(() => a.sala.meta.state === 'playing' && b.sala.meta.state === 'playing');
  await niega(ana.set(`${codigo}/meta/figs/f1`, figura('x', [0]))); // no cambia en juego
  await niega(beto.update(codigo, { 'calls/r1/n5': 1, last: { n: 'n5', r: 'r1', seq: 1, at: sdk.serverTimestamp() } }));
  await niega(ana.set(`${codigo}/calls/r1/n5`, 1)); // sin actualizar «last»

  await a.s.cantar();
  await espera(() => listaCantados(b.sala.calls?.r1).length === 1);
  await niega(beto.set(`${codigo}/cards/r1/${beto.uid}`, generarCarton())); // ya empezó
  const ya = listaCantados(a.sala.calls.r1)[0];
  await niega(ana.update(codigo, { [`calls/r1/n${ya}`]: 2, last: { n: `n${ya}`, r: 'r1', seq: 2, at: sdk.serverTimestamp() } })); // repetido
  await niega(ana.update(codigo, { 'calls/r1/n76': 2, last: { n: 'n76', r: 'r1', seq: 2, at: sdk.serverTimestamp() } }));

  // premios falsos
  await niega(b.s.reclamar('ll'));
  await niega(beto.set(`${codigo}/winners/r1/f1/seq`, 1)); // no puede cerrar un premio ajeno

  // hasta que alguien complete el cartón
  let ganador = null;
  while (!ganador) {
    const previos = listaCantados(a.sala.calls.r1).length;
    await a.s.cantar();
    await espera(() => listaCantados(a.sala.calls.r1).length === previos + 1 && listaCantados(b.sala.calls.r1).length === previos + 1);
    const set = new Set(listaCantados(b.sala.calls.r1));
    if (Object.values(cartonB).every((n) => set.has(n))) ganador = beto.uid;
  }
  assert.deepEqual(listaCantados(a.sala.calls.r1), listaCantados(b.sala.calls.r1));
  await b.s.reclamar('f1');
  await b.s.reclamar('ll');
  await espera(() => a.sala.winners?.r1?.ll?.uids?.[beto.uid]);
  await niega(a.s.cantar()); // ronda terminada

  await a.s.nuevaRonda();
  await espera(() => b.sala.meta.round === 2);
  await b.s.guardarCarton();
  a.s.detener(); b.s.detener();
});

test('un premio ya cantado queda cerrado cuando sale otro número', async () => {
  const codigo = await ana.api.crear('Ana');
  await beto.api.unirse(codigo, 'Beto');
  const a = abrir(ana, codigo); const b = abrir(beto, codigo);
  await espera(() => a.sala && b.sala);
  const carton = generarCarton();
  await a.s.guardarCarton(carton); await b.s.guardarCarton(carton);
  await a.s.guardarFigura('f1', figura('Una', [0]));
  await a.s.iniciar();
  const sacar = (n, seq) => ana.update(codigo, { [`calls/r1/n${n}`]: seq, last: { n: `n${n}`, r: 'r1', seq, at: sdk.serverTimestamp() } });
  await sacar(carton.c0, 1);
  await a.s.reclamar('f1');
  await b.s.reclamar('f1'); // empate en el mismo número
  const c = await cliente(); // llega con la ronda en curso: mira, no juega
  await c.api.unirse(codigo, 'Caro');
  await niega(c.set(`${codigo}/cards/r1/${c.uid}`, carton));
  await niega(c.update(`${codigo}/winners/r1/f1`, { seq: 1, [`uids/${c.uid}`]: true }));
  await sacar(carton.c1, 2);
  await niega(beto.update(`${codigo}/winners/r1/f1`, { seq: 2, [`uids/${beto.uid}`]: true }));
  a.s.detener(); b.s.detener();
});

test('presencia, reconexión y retomar la sala', async () => {
  const codigo = await ana.api.crear('Ana');
  const c = await cliente();
  await c.api.unirse(codigo, 'Caro');
  const a = abrir(ana, codigo); const v = abrir(c, codigo);
  await espera(() => a.sala?.players[c.uid]?.online && v.sala);
  await v.s.guardarCarton();
  await new Promise((r) => { setTimeout(r, 200); });
  sdk.goOffline(c.db);
  await espera(() => a.sala.players[c.uid].online === false);
  sdk.goOnline(c.db);
  await espera(() => a.sala.players[c.uid].online === true);
  assert.equal(await c.api.retomar(codigo), true);
  assert.ok(await c.get(`${codigo}/cards/r1/${c.uid}`));
  assert.equal(await extra.api.retomar(codigo), false);
  a.s.detener(); v.s.detener();
});

test('retirar a un jugador le quita el acceso y no puede volver', async () => {
  const codigo = await ana.api.crear('Ana');
  await beto.api.unirse(codigo, 'Beto');
  const a = abrir(ana, codigo); const b = abrir(beto, codigo);
  await espera(() => a.sala && b.sala);
  await a.s.retirarJugador(beto.uid);
  await espera(() => b.salida);
  assert.equal(b.salida.tipo, 'retirado');
  await assert.rejects(beto.api.unirse(codigo, 'Beto'), (e) => e.tipo === 'retirado');
  a.s.detener();
});

test('cerrar la sala avisa a los demás', async () => {
  const codigo = await ana.api.crear('Ana');
  await beto.api.unirse(codigo, 'Beto');
  const a = abrir(ana, codigo); const b = abrir(beto, codigo);
  await espera(() => a.sala && b.sala);
  await niega(beto.set(codigo, null));
  await a.s.cerrarSala();
  await espera(() => b.salida);
  assert.equal(b.salida.tipo, 'cerrada');
});

test('si el anfitrión lleva más de un minuto fuera, otro jugador toma el control', async () => {
  const codigo = await ana.api.crear('Ana');
  await beto.api.unirse(codigo, 'Beto');
  const b = abrir(beto, codigo);
  await espera(() => b.sala);
  assert.equal(b.s.puedeTomarAnfitrion(), false);
  await niega(b.s.tomarAnfitrion());
  await admin(`${codigo}/players/${ana.uid}/online`, false);
  await niega(b.s.tomarAnfitrion()); // aún en gracia
  await admin(`${codigo}/players/${ana.uid}/lastSeen`, Date.now() - 61000);
  await espera(() => b.s.puedeTomarAnfitrion());
  await b.s.tomarAnfitrion();
  await espera(() => b.s.esAnfitrion());
  b.s.detener();
});
