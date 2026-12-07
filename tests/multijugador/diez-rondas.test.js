// @ts-check
/**
 * E2E multijugador: 10 rondas completas con 4 navegadores independientes
 * (cada uno con su propio almacenamiento = identidad anónima distinta) contra
 * Auth, Realtime Database y Cloud Functions en el emulador.
 *
 * Ejecutar con `npm run test:multijugador` (levanta todo con
 * scripts/juego-local.mjs --rapido y apaga al terminar).
 *
 * M1  Crear sala y unirse con el código: 4 jugadores, 4 identidades distintas.
 * M2  10 rondas: nueva ronda de un toque, cantar, reclamar desde la UI, cierre y finalización automática.
 * M3  Reconexión: recargar a mitad de ronda devuelve la misma sala y el MISMO cartón.
 * M4  Corte de red: un cliente sin conexión se pone al día al volver.
 * M5  Salida voluntaria: el jugador deja de aparecer para los demás.
 * M6  Servidor: 10 historiales, sin bolas repetidas, puntajes = suma de premios, igual en todas las pantallas.
 * M7  Presencia: cada cliente conectado ocupa una ranura s0…s4 vigente.
 * M8  Limpieza: la sala de prueba se borra del emulador al final.
 * M9  Ninguna solicitud sale de este equipo (sin producción, sin CDN).
 * Dos de los clientes simulan Android por http en la red local: sin Web Locks ni
 * crypto.randomUUID (no existen en contextos no seguros).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, devices } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { limpiarSalasPrueba } from "../../scripts/limpiar-salas-prueba.mjs";
import { completionIndex, prizeCells } from "../../shared/bingo-core.js";

const APP = process.env.BINGO_APP_URL ?? "http://127.0.0.1:5173/";
const HOST = new URL(APP).hostname;
const DB = `http://${HOST}:9000`;
const NS = "demo-bingo-familiar";
const ROUNDS = 10;
const MAX_BALLS = 60;

/** @param {string} path */
async function admin(path) {
  const res = await fetch(`${DB}/${path}.json?ns=${NS}`, { headers: { Authorization: "Bearer owner" } });
  return res.json();
}

/** @type {import("playwright").Browser} */
let browser;
/** @type {Array<{name: string, context: import("playwright").BrowserContext, page: import("playwright").Page, uid: string, requests: string[], errors: string[]}>} */
const players = [];
let roomId = "";
let code = "";

/** Teléfonos emulados (Android e iPhone) y un escritorio, en contextos independientes. */
const DEVICES = ["Pixel 7", "Galaxy S9+", "iPhone 13", "Desktop Chrome"];

/** @param {string} name */
async function open(name) {
  const context = await browser.newContext({ ...devices[DEVICES[players.length % DEVICES.length]] });
  /** @type {string[]} */ const requests = [];
  /** @type {string[]} */ const errors = [];
  context.on("request", (r) => requests.push(r.url()));
  // Jugadores 2 y 3: mismas limitaciones que Android por http://192.168.x.x
  // (contexto no seguro): sin Web Locks ni crypto.randomUUID.
  if (players.length === 1 || players.length === 2) {
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true });
      // @ts-ignore
      delete Crypto.prototype.randomUUID;
    });
  }
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(APP);
  await page.waitForSelector("body[data-ready=true]", { timeout: 30000 });
  const uid = /** @type {string} */ (await page.getAttribute("#fb-status", "data-uid"));
  await page.fill("[data-testid=nombre]", name);
  const p = { name, context, page, uid, requests, errors };
  players.push(p);
  return p;
}

/** @param {import("playwright").Page} page */
const phaseOf = (page) => page.getAttribute("[data-testid=fase]", "data-phase");
/** @param {import("playwright").Page} page */
const countOf = async (page) => Number(((await page.textContent("[data-testid=conteo]")) ?? "0").split(" ")[0]);
/** @param {import("playwright").Page} page */
const cardOf = (page) => page.$$eval("[data-testid=carton] td", (tds) => tds.map((t) => t.textContent).join(","));

/** @param {import("playwright").Page} page @param {number} round */
async function waitPlaying(page, round) {
  await page.waitForFunction(
    (r) => {
      const label = document.querySelector("[data-testid=ronda]");
      const phase = document.querySelector("[data-testid=fase]")?.getAttribute("data-phase");
      return label?.getAttribute("data-round") === String(r) && (phase === "playing" || phase === "closing" || phase === "finished") &&
        document.querySelectorAll("[data-testid=carton] td").length === 25;
    },
    round,
    { timeout: 30000 },
  );
}

/** @param {typeof players} active */
async function clickClaims(active) {
  for (const p of active) {
    for (const t of ["fig1", "fig2", "full"]) {
      const b = p.page.locator(`[data-testid=reclamar-${t}]`);
      if (await b.isEnabled().catch(() => false)) await b.click().catch(() => {});
    }
  }
}

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  if (roomId) await limpiarSalasPrueba({ host: HOST, roomIds: [roomId] }).catch(() => {});
});

describe("prueba familiar multijugador (emuladores)", () => {
  it("M1-M9: 10 rondas con 4 clientes independientes", async () => {
    // M1
    const host = await open("Abuela Nena");
    await host.page.click("[data-testid=crear]");
    await host.page.waitForFunction(() => /^[A-Z0-9]{5}$/.test(document.querySelector("[data-testid=codigo-sala]")?.textContent ?? ""));
    code = /** @type {string} */ (await host.page.textContent("[data-testid=codigo-sala]"));
    for (const name of ["Tío Lucho", "Prima Coni", "Vale"]) {
      const p = await open(name);
      await p.page.fill("[data-testid=codigo]", code);
      await p.page.click("[data-testid=unirse]");
      await p.page.waitForFunction((c) => document.querySelector("[data-testid=codigo-sala]")?.textContent === c, code);
    }
    expect(new Set(players.map((p) => p.uid)).size).toBe(4);
    await host.page.waitForFunction(() => document.querySelectorAll("[data-testid=jugadores] li").length === 4);
    const cur = await admin(`userRooms/${host.uid}/current`);
    roomId = cur.roomId;
    expect(cur.code).toBe(code);

    let active = [...players];
    for (let round = 1; round <= ROUNDS; round++) {
      // M5: Vale sale antes de la ronda 8.
      if (round === 8) {
        const vale = /** @type {any} */ (active.find((p) => p.name === "Vale"));
        await vale.page.click("[data-testid=salir]");
        await vale.page.waitForSelector("#screen-home:not(.hidden)");
        active = active.filter((p) => p !== vale);
        await host.page.waitForFunction(() => document.querySelectorAll("[data-testid=jugadores] li").length === 3, null, { timeout: 15000 });
      }

      await host.page.waitForSelector("[data-testid=nueva-ronda]:not([disabled])", { timeout: 30000 });
      await host.page.click("[data-testid=nueva-ronda]");
      for (const p of active) await waitPlaying(p.page, round);

      let reconnected = false;
      let offlineDone = false;
      for (;;) {
        const phase = await phaseOf(host.page);
        if (phase === "closing" || phase === "finished") break;
        const n = await countOf(host.page);

        // M3: recarga a mitad de la ronda 3.
        if (round === 3 && n >= 8 && !reconnected) {
          reconnected = true;
          const beto = active[1];
          const before = await cardOf(beto.page);
          await beto.page.reload();
          await beto.page.waitForSelector("body[data-ready=true]", { timeout: 30000 });
          await waitPlaying(beto.page, 3);
          expect(await beto.page.getAttribute("#fb-status", "data-uid")).toBe(beto.uid);
          expect(await cardOf(beto.page)).toBe(before);
        }
        // M4: corte de red de 4 s en la ronda 6.
        if (round === 6 && n >= 5 && !offlineDone) {
          offlineDone = true;
          const coni = active[2];
          await coni.context.setOffline(true);
          for (let i = 0; i < 4; i++) {
            await host.page.click("[data-testid=sacar-bola]").catch(() => {});
            await host.page.waitForTimeout(400);
          }
          await coni.context.setOffline(false);
          const target = await countOf(host.page);
          await coni.page.waitForFunction(
            (t) => Number((document.querySelector("[data-testid=conteo]")?.textContent ?? "0").split(" ")[0]) >= t,
            target,
            { timeout: 30000 },
          );
        }

        await clickClaims(active);
        if (n >= MAX_BALLS) {
          // Antes de cerrar: todo premio que un cartón completa (según el servidor)
          // y que sigue abierto debe haber sido reclamado desde la interfaz.
          await host.page.waitForTimeout(800);
          await clickClaims(active);
          await host.page.waitForTimeout(800);
          const live = await admin(`rooms/${roomId}/live`);
          const cards = (await admin(`roomPrivate/${roomId}/cards/${live.roundKey}`)) ?? {};
          for (const p of active) {
            for (const t of /** @type {const} */ (["fig1", "fig2", "full"])) {
              const prize = live.round.prizes[t];
              const ci = completionIndex(cards[p.uid], prizeCells(live.round.settings, t), live.round.called);
              if (ci !== null && prize.status !== "closed") {
                expect(prize.winners?.[p.uid], `ronda ${round}: ${p.name} completó ${t} y no quedó registrado`).toBeTruthy();
              }
            }
          }
          await host.page.click("[data-testid=terminar]").catch(() => {});
        } else {
          const call = host.page.locator("[data-testid=sacar-bola]");
          if (await call.isEnabled().catch(() => false)) await call.click().catch(() => {});
        }
        await host.page.waitForTimeout(350);
      }
      // Últimos reclamos dentro de la ventana y cierre automático (finalizeRound desde los clientes).
      await clickClaims(active);
      for (const p of active) {
        await p.page.waitForSelector("[data-testid=fase][data-phase=finished]", { timeout: 40000 });
      }
      const counts = await Promise.all(active.map((p) => countOf(p.page)));
      expect(new Set(counts).size, `ronda ${round}: todas las pantallas ven las mismas bolas`).toBe(1);
    }
    await host.page.waitForSelector("[data-testid=nueva-ronda]:not([disabled])", { timeout: 30000 });

    // M6: verificación en el servidor.
    const room = await admin(`rooms/${roomId}`);
    const history = Object.values(room.history ?? {});
    expect(history).toHaveLength(ROUNDS);
    /** @type {Record<string, number>} */
    const expected = {};
    let prizesAwarded = 0;
    for (const h of /** @type {any[]} */ (history)) {
      expect(new Set(h.called).size).toBe(h.called.length);
      for (const t of ["fig1", "fig2", "full"]) {
        for (const [uid, w] of Object.entries(h.prizes?.[t]?.winners ?? {})) {
          expected[uid] = (expected[uid] ?? 0) + /** @type {any} */ (w).points;
          prizesAwarded++;
        }
      }
    }
    expect(prizesAwarded).toBeGreaterThan(0);
    const resumen = /** @type {any[]} */ (history).map((h) => ({
      ronda: h.roundKey,
      bolas: h.calledCount,
      cierre: h.closingReason,
      premios: Object.fromEntries(["fig1", "fig2", "full"].map((t) => [t, Object.keys(h.prizes?.[t]?.winners ?? {}).length])),
    }));
    const evidencia = {
      app: APP,
      fecha: new Date().toISOString(),
      clientes: await Promise.all(
        players.map(async (p, i) => ({
          dispositivo: DEVICES[i % DEVICES.length],
          webLocks: i >= 3 || p.page.isClosed() ? undefined : await p.page.evaluate(() => Boolean(/** @type {any} */ (navigator).locks)),
        })),
      ),
      premios: prizesAwarded,
      puntajes: Object.values(room.live.scores ?? {}),
      rondas: resumen,
    };
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/multijugador-evidencia.json", JSON.stringify(evidencia, null, 2));
    for (const [uid, pts] of Object.entries(room.live.scores ?? {})) expect(pts).toBe(expected[uid] ?? 0);
    for (const uid of Object.keys(expected)) expect(room.live.scores[uid]).toBe(expected[uid]);
    // Las pantallas muestran los mismos porotos que el servidor.
    for (const p of active) {
      const shown = await p.page.$$eval("[data-testid=jugadores] li", (ls) =>
        Object.fromEntries(ls.map((l) => [l.getAttribute("data-uid"), Number(l.children[1]?.textContent?.split(" ")[0])])),
      );
      for (const [uid, pts] of Object.entries(shown)) expect(pts, `${p.name} ve ${uid}`).toBe(room.live.scores?.[uid] ?? 0);
    }
    expect(room.live.roster[players[3].uid]).toBe("left");

    // M7: presencia en ranuras.
    for (const p of active) {
      const slots = Object.entries(room.presence?.[p.uid]?.slots ?? {});
      expect(slots.length, p.name).toBeGreaterThan(0);
      for (const [k] of slots) expect(k).toMatch(/^s[0-4]$/);
    }

    // M9: nada sale de este equipo.
    for (const p of players) {
      for (const u of p.requests) expect(new URL(u).hostname, u).toBe(HOST);
      expect(p.errors, p.name).toEqual([]);
    }

    // M8: limpieza de la sala de prueba.
    const r = await limpiarSalasPrueba({ host: HOST, roomIds: [roomId] });
    expect(r.rooms).toEqual([roomId]);
    expect(await admin(`rooms/${roomId}`)).toBeNull();
    expect(await admin(`roomPrivate/${roomId}`)).toBeNull();
    expect(await admin(`roomCodes/${code}`)).toBeNull();
    roomId = "";
  }, 900000);
});
