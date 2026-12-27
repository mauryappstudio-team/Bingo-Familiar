// Clientes de Firebase independientes contra los emuladores, para las pruebas sin navegador.
import assert from 'node:assert/strict';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInAnonymously } from 'firebase/auth';
import * as sdk from 'firebase/database';
import { crearCliente } from '../js/sala.js';
import { NS } from './cargar-reglas.js';

const apps = [];
let serie = 0;

// firebase emulators:exec define esta variable y el SDK la prefiere a databaseURL: impediría usar un intermediario.
delete process.env.FIREBASE_DATABASE_EMULATOR_HOST;

/** puerto: para pasar por un intermediario. sdkSala y limiteMs: solo para la capa de sala. */
export async function cliente({ conAuth = true, puerto = 9000, sdkSala = {}, limiteMs } = {}) {
  const app = initializeApp({ apiKey: 'x', projectId: 'demo-bingo-familiar', databaseURL: `http://127.0.0.1:${puerto}?ns=${NS}` }, `c${serie++}`);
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
    uid, db, en, api: crearCliente({ sdk: { ...sdk, ...sdkSala }, db, uid, limiteMs }),
    set: (r, v) => sdk.set(en(r), v),
    update: (r, v) => sdk.update(en(r), v),
    get: async (r) => (await sdk.get(en(r))).val(),
  };
}
/** Lectura de administrador: lo que de verdad quedó guardado en el servidor. */
export async function guardado(ruta) {
  const r = await fetch(`http://127.0.0.1:9000/rooms/${ruta}.json?ns=${NS}`, { headers: { Authorization: 'Bearer owner' } });
  return r.json();
}
export async function admin(ruta, valor) {
  const r = await fetch(`http://127.0.0.1:9000/rooms/${ruta}.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(valor) });
  assert.equal(r.status, 200);
}
export const niega = (p) => assert.rejects(p, (e) => /permission|permiso/i.test(`${e.code} ${e.message} ${e.tipo}`));
export const espera = async (f, ms = 5000) => {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > fin) throw new Error('tiempo agotado');
    await new Promise((r) => { setTimeout(r, 25); });
  }
};
export function abrir(c, codigo) {
  const v = { sala: null, salida: null };
  v.s = c.api.abrir(codigo, { alCambiar: (x) => { v.sala = x; }, alSalir: (e) => { v.salida = e; } });
  return v;
}
export const cerrarTodo = () => Promise.all(apps.map((a) => deleteApp(a)));
