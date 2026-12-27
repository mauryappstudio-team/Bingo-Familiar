import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as n from '../js/nucleo.js';
import { elegirConfig } from '../js/firebase-config.js';

const leer = (r) => readFileSync(new URL(`../${r}`, import.meta.url), 'utf8');

test('cartón: 24 números, por columna y sin repetir', () => {
  for (let v = 0; v < 300; v++) {
    const c = n.generarCarton();
    assert.equal(Object.keys(c).length, 24);
    assert.equal(new Set(Object.values(c)).size, 24);
    for (const i of n.CASILLAS) assert.equal(n.letraDe(c[`c${i}`]), n.LETRAS[Math.floor(i / 5)]);
  }
});

test('siguienteNumero recorre 1..75 sin repetir y termina en null', () => {
  const ya = [];
  for (let i = 0; i < 75; i++) ya.push(n.siguienteNumero(ya));
  assert.equal(new Set(ya).size, 75);
  assert.equal(Math.max(...ya), 75);
  assert.equal(n.siguienteNumero(ya), null);
});

test('códigos: válidos, sin I ni O, y normalización', () => {
  for (let i = 0; i < 200; i++) assert.ok(n.codigoValido(n.generarCodigo()));
  assert.equal(n.normalizarCodigo(' ab-cde9x'), 'ABCDE');
  assert.ok(!n.codigoValido('ABCDO'));
  assert.ok(!n.codigoValido('ABC'));
});

test('faltan y casillas de cada premio', () => {
  const c = n.generarCarton();
  const figs = n.FIGURAS_INICIALES;
  assert.equal(n.faltan('f1', figs, c, []), 4);
  assert.equal(n.faltan('ll', figs, c, []), 24);
  assert.equal(n.faltan('f1', figs, c, [c.c0, c.c4, c.c20, c.c24]), 0);
  assert.equal(n.faltan('ll', figs, c, Object.values(c)), 0);
  for (const p of Object.values(n.PRESETS_1)) assert.ok(p.length <= n.MAX_FIG1);
});

test('marcador cuenta figuras y bingos, nunca montos', () => {
  assert.deepEqual(
    n.marcador({ r1: { f1: { seq: 9, uids: { a: true, b: true } }, ll: { seq: 50, uids: { a: true } } }, r2: { f2: { seq: 3, uids: { b: true } } } }),
    { a: { figuras: 1, bingos: 1 }, b: { figuras: 2, bingos: 0 } },
  );
});

test('errores: distingue permiso, red, Auth desactivada y cuota', () => {
  const tipo = (code) => n.clasificarError({ code }).tipo;
  assert.equal(tipo('PERMISSION_DENIED'), 'permiso');
  assert.equal(tipo('auth/network-request-failed'), 'sin-red');
  assert.equal(tipo('auth/configuration-not-found'), 'auth-desactivada');
  assert.equal(tipo('auth/admin-restricted-operation'), 'auth-desactivada');
  assert.equal(tipo('auth/quota-exceeded'), 'cuota');
  assert.equal(tipo('otro'), 'desconocido');
});

test('los emuladores solo se usan en el propio equipo', () => {
  assert.equal(elegirConfig({ hostname: 'mauryappstudio-team.github.io', search: '?emulador=1' }).emulador, false);
  assert.equal(elegirConfig({ hostname: 'localhost', search: '' }).emulador, false);
  assert.equal(elegirConfig({ hostname: 'localhost', search: '?emulador=1' }).emulador, true);
});

test('la app no contiene dinero, apuestas ni clave de anfitrión', () => {
  const archivos = ['index.html', 'manifest.json', 'css/app.css', ...readdirSync(new URL('../js/', import.meta.url)).map((a) => `js/${a}`)];
  const prohibido = /apuest|saldo|\bpozo|recarg(?!ar)|dinero(?!\.)|\bpesos\b|deposit|\$\s?\d|💰|💵|toLocaleString|HOST_PASSWORD|checkPassword/i;
  for (const a of archivos) assert.doesNotMatch(leer(a), prohibido, a);
});

test('accesibilidad básica: permite zoom y usa idioma y región en vivo', () => {
  const html = leer('index.html');
  assert.doesNotMatch(html, /user-scalable=no|maximum-scale/);
  assert.match(html, /lang="es-CL"/);
  assert.match(html, /aria-live/);
});
