// Dos navegadores independientes (sesiones anónimas distintas) contra los emuladores.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright';
import { cargarReglas } from './cargar-reglas.js';

const BASE = 'http://127.0.0.1:5000/?emulador=1';
const FOTOS = process.env.CAPTURAS;
let navegador;
const errores = [];
const externas = [];

async function telefono(url = BASE) {
  const ctx = await navegador.newContext({ ...devices['Pixel 7'], locale: 'es-CL' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errores.push(e.message));
  p.on('request', (r) => { const h = new URL(r.url()).hostname; if (h && h !== '127.0.0.1') externas.push(r.url()); });
  await p.goto(url);
  return p;
}
const ver = (p, sel, texto) => p.locator(sel).filter({ hasText: texto }).first().waitFor({ timeout: 8000 });
const foto = async (p, nombre) => { if (FOTOS) { mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: `${FOTOS}/${nombre}.png` }); } };
const cuenta = (p) => p.locator('#cuenta').textContent().then(Number);
const carton = (p) => p.locator('#carton button').allTextContents();

before(async () => { await cargarReglas(); navegador = await chromium.launch(); });
after(async () => { await navegador?.close(); });

test('partida entre dos teléfonos: crear, invitar, sincronizar, reconectar y ganar', async () => {
  const ana = await telefono();
  await ver(ana, '#conexion', 'Conectado');
  await ana.fill('#nombre', 'Ana <b>');
  await foto(ana, '1-inicio');
  await ana.click('#b-crear');
  await ana.locator('#e-codigo').filter({ hasText: /^[A-Z]{5}$/ }).waitFor();
  const codigo = await ana.locator('#e-codigo').textContent();
  assert.ok(decodeURIComponent(await ana.locator('#b-whatsapp').getAttribute('href')).includes(`sala=${codigo}`));

  // Beto abre el enlace: el código ya viene escrito.
  const beto = await telefono(`${BASE}&sala=${codigo}`);
  assert.equal(await beto.inputValue('#codigo'), codigo);
  await beto.fill('#nombre', 'Beto');
  await beto.click('#b-unirse');
  await ver(beto, '#e-espera', 'Esperando');
  await ver(ana, '#t-jugadores', '(2)');
  await foto(ana, '2-espera');
  await ana.click('#t-jugadores');
  await ver(ana, '#jugadores li', 'Ana <b> (tú) 👑 anfitrión');
  await ver(ana, '#jugadores li', 'con cartón');
  await foto(ana, '5-jugadores');
  await ana.click('#t-figuras');
  await foto(ana, '4-figuras');
  await ana.selectOption('#ed-preset', 'Esquina');
  await ana.click('#ed-guardar');
  await ver(ana, '#ed-estado', 'guardada');
  await beto.click('#t-figuras');
  await ver(beto, '#figuras h2', 'Esquina');
  await beto.click('#t-juego');
  await ana.click('#t-juego');

  assert.equal(await beto.locator('#b-iniciar').isVisible(), false);
  await ana.click('#b-iniciar');
  await beto.locator('#tablero').waitFor();
  assert.equal(await beto.locator('#control').isVisible(), false);
  for (let i = 1; i <= 5; i++) {
    await ana.click('#b-cantar');
    await ver(beto, '#cuenta', new RegExp(`^${i}$`));
  }
  assert.equal(await ana.locator('#bola-num').textContent(), await beto.locator('#bola-num').textContent());

  // Recargar recupera sala, jugador y cartón.
  const antes = await carton(beto);
  assert.equal(antes.length, 24);
  await beto.reload();
  await ver(beto, '#cuenta', /^5$/);
  assert.deepEqual(await carton(beto), antes);

  // Se corta la red y vuelve: el estado es visible y no se pierde ningún número.
  await beto.context().setOffline(true);
  await ver(beto, '#conexion', 'Sin conexión');
  await foto(beto, '6-sin-conexion');
  await ana.click('#t-jugadores');
  await ver(ana, '#jugadores li', /Beto.*Desconectado/s);
  await ana.click('#t-juego');
  await ana.click('#b-cantar');
  await ver(ana, '#cuenta', /^6$/);
  await beto.context().setOffline(false);
  await beto.locator('#conexion[data-estado=conectado]').waitFor({ timeout: 20000 });
  await ver(beto, '#cuenta', /^6$/);
  await ana.click('#t-jugadores');
  await ver(ana, '#jugadores li', /Beto.*En línea/s);
  await ana.click('#t-juego');

  // Se juega hasta el bingo; cada uno canta en cuanto completa.
  await foto(beto, '3-juego');
  for (let i = 0; i < 80; i++) {
    for (const p of [ana, beto]) {
      if (await p.locator('#d-fiesta[open]').count()) await p.click('#b-fiesta');
    }
    if (await beto.locator('[data-premio=ll].premio-cerrado').count()) break;
    let canto = false;
    for (const p of [ana, beto]) {
      const b = p.locator('#premios button:not([disabled])').first();
      if (await b.count()) {
        const premio = await b.getAttribute('data-premio');
        await b.click();
        for (const q of [ana, beto]) await q.locator('#d-fiesta[open]').waitFor();
        if (premio === 'll') {
          for (const q of [ana, beto]) await ver(q, '#fiesta-titulo', '¡BINGO!');
          await foto(ana, '7-bingo');
        }
        canto = true;
        break;
      }
    }
    if (canto) continue;
    const previos = await cuenta(ana);
    await ana.click('#b-cantar');
    for (const p of [ana, beto]) await ver(p, '#cuenta', new RegExp(`^${previos + 1}$`));
  }
  assert.equal(await beto.locator('[data-premio=ll].premio-cerrado').count(), 1);
  assert.equal(await ana.locator('#premios').innerText(), await beto.locator('#premios').innerText());

  // Nueva ronda: cartones nuevos para ambos.
  await ana.click('#b-cantar');
  await ver(beto, '#s-ronda', 'Ronda 2');
  await beto.locator('#carton button').first().waitFor();
  assert.notDeepEqual(await carton(beto), antes);
  await ana.click('#t-jugadores');
  assert.match(await ana.locator('#jugadores').innerText(), /Bingos: 1/);

  // Salir y cerrar.
  await ana.click('#b-salir');
  await ana.click('#pregunta-extra');
  await ver(beto, '#inicio-error', 'cerró la sala');
  await ana.context().close(); await beto.context().close();
});

/** Teléfono que deja de recibir respuestas justo cuando envía su ingreso: el servidor lo recibe, pero no llega la confirmación. */
async function telefonoCortado(url) {
  let mudo = false; let cortado = false; let enchufe;
  const ctx = await navegador.newContext({ ...devices['Pixel 7'], locale: 'es-CL' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errores.push(e.message));
  await p.routeWebSocket(/127\.0\.0\.1:9000/, (ws) => {
    enchufe = ws;
    const servidor = ws.connectToServer();
    ws.onMessage((m) => {
      if (!cortado && /"a":"p".*\/players\//.test(String(m))) { cortado = true; mudo = true; }
      servidor.send(m);
    });
    servidor.onMessage((m) => { if (!mudo) ws.send(m); });
  });
  await p.goto(url);
  await ver(p, '#conexion', 'Conectado');
  p.volver = async () => { mudo = false; await enchufe.close(); };
  return p;
}

test('corte al unirse: no se informa un fracaso, no se puede repetir y se resuelve solo', async () => {
  const ana = await telefono();
  await ana.fill('#nombre', 'Ana');
  await ana.click('#b-crear');
  await ana.locator('#e-codigo').filter({ hasText: /^[A-Z]{5}$/ }).waitFor();
  const codigo = await ana.locator('#e-codigo').textContent();
  await ana.click('#t-jugadores');

  const [beto, caro, dani] = await Promise.all(['Beto', 'Caro', 'Dani'].map(async (nombre) => {
    const p = await telefonoCortado(`${BASE}&sala=${codigo}`);
    await p.fill('#nombre', nombre);
    await p.click('#b-unirse');
    await p.locator('#pendiente').waitFor({ timeout: 20000 }); // plazo de 12 s
    assert.match(await p.locator('#pendiente-texto').textContent(), new RegExp(`${codigo}.*todavía no sabemos`));
    assert.equal(await p.locator('#inicio-error').textContent(), '');
    for (const b of ['#b-unirse', '#b-crear']) assert.equal(await p.locator(b).isDisabled(), true);
    return p;
  }));
  await foto(beto, '8-ingreso-pendiente');
  await ver(ana, '#t-jugadores', '(4)'); // el servidor sí los inscribió

  await beto.volver(); // Beto espera: entra solo
  await ver(beto, '#e-espera', 'Esperando');

  await caro.click('#b-cancelar'); // Caro cancela: desaparece de la sala
  assert.equal(await caro.locator('#pendiente').isVisible(), false);
  assert.equal(await caro.locator('#b-unirse').isDisabled(), false);
  await caro.volver();
  await ver(ana, '#t-jugadores', '(3)');
  await caro.waitForFunction(() => localStorage.getItem('bingo.sala') === null);

  await dani.reload(); // Dani recarga con el ingreso en duda: se comprueba en el servidor
  await dani.locator('#pendiente').waitFor({ state: 'hidden' });
  await dani.volver();
  await ver(dani, '#e-espera', 'Esperando');

  await ver(ana, '#jugadores li', /Beto.*En línea/s);
  await ver(ana, '#jugadores li', /Dani.*En línea/s);
  assert.equal(await ana.locator('#jugadores li').count(), 3);
  await Promise.all([ana, beto, caro, dani].map((p) => p.context().close()));
});

test('mensajes de error: sala inexistente, código corto y servidor sin acceso anónimo', async () => {
  const p = await telefono();
  await p.fill('#nombre', 'Caro');
  await p.fill('#codigo', 'AB');
  await p.click('#b-unirse');
  await ver(p, '#inicio-error', '5 letras');
  await p.fill('#codigo', 'zzzzz');
  await p.click('#b-unirse');
  await ver(p, '#inicio-error', 'No existe una sala');
  await p.context().close();

  // Mismo estado que hoy tiene el proyecto real.
  const ctx = await navegador.newContext();
  const q = await ctx.newPage();
  await q.route('**/accounts:signUp*', (r) => r.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"code":400,"message":"CONFIGURATION_NOT_FOUND"}}' }));
  await q.goto(BASE);
  await ver(q, '#conexion', 'no acepta el ingreso');
  await q.fill('#nombre', 'Caro');
  await q.click('#b-crear');
  await ver(q, '#inicio-error', 'No es un problema de tu internet');
  await ctx.close();
});

test('modo automático y marcado manual', async () => {
  const p = await telefono();
  await p.fill('#nombre', 'Dani');
  await p.click('#b-crear');
  await p.click('#b-iniciar');
  await p.check('[value=manual]');
  await p.selectOption('#intervalo', '4');
  await p.check('#auto');
  await ver(p, '#cuenta', /^1$/);
  await p.uncheck('#auto');
  while (!(await p.locator('#carton .pista').count())) { const a = await cuenta(p); await p.click('#b-cantar'); await ver(p, '#cuenta', new RegExp(`^${a + 1}$`)); }
  await p.locator('#carton .pista').first().click();
  assert.equal(await p.locator('#carton button.marcada').count(), 1);
  await p.reload();
  await p.locator('#carton button.marcada').waitFor();
  await p.context().close();
});

test('no se desborda en 320 px ni en escritorio, y no hay errores ni pedidos a terceros', async () => {
  for (const width of [320, 1280]) {
    const ctx = await navegador.newContext({ viewport: { width, height: 700 } });
    const p = await ctx.newPage();
    await p.goto(BASE);
    await p.fill('#nombre', 'Eva');
    await p.click('#b-crear');
    await p.locator('#carton button').first().waitFor();
    for (const t of ['#t-juego', '#t-figuras', '#t-jugadores']) {
      await p.click(t);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${t} a ${width}px`);
    }
    await ctx.close();
  }
  assert.deepEqual(errores, []);
  assert.deepEqual(externas, []);
});
