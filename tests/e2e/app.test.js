// @ts-check
/**
 * Pruebas de extremo a extremo (Etapa 1B) con Chromium real.
 * Requieren Hosting, Auth y Realtime Database emulados: `npm run test:e2e`.
 *
 * E2E-1  Identidad anónima creada y persistente al recargar.
 * E2E-2  Otro navegador (otro almacenamiento) obtiene otra identidad.
 * E2E-3  Ninguna solicitud de red sale hacia Firebase de producción ni al CDN.
 * E2E-4  Sin emuladores, la app falla de forma segura (sin alternativa a producción).
 * E2E-5  Servida desde un host que no es local, la app se niega a arrancar.
 * E2E-6  Desde el navegador, el SDK real no puede escribir datos de juego ni listar salas.
 * E2E-7  La clave y el modal de anfitrión ya no existen; crear/unirse informan que llegan en 1C.
 */
import { readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const APP = "http://127.0.0.1:5000/";
const PUBLIC_DIR = fileURLToPath(new URL("../../public/", import.meta.url));
const PROD_HOST = /(^|\.)(firebaseio\.com|firebasedatabase\.app|firebaseapp\.com|web\.app|cloudfunctions\.net|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firebaseinstallations\.googleapis\.com|firebase\.googleapis\.com|gstatic\.com)$/;
/** Hosts permitidos: el propio equipo. Las fuentes de Google se bloquean (no son Firebase). */
const LOCAL = new Set(["127.0.0.1", "localhost"]);
const FONTS = /^fonts\.(googleapis|gstatic)\.com$/;

/** @type {import("playwright").Browser} */
let browser;

beforeAll(async () => {
  const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
});
afterAll(async () => {
  await browser?.close();
});

/**
 * Abre un contexto aislado que registra todas las solicitudes de red.
 * @param {{blockEmulators?: boolean}} [opts]
 */
async function openContext(opts = {}) {
  const context = await browser.newContext();
  /** @type {string[]} */
  const requests = [];
  context.on("request", (req) => requests.push(req.url()));
  await context.route((url) => FONTS.test(url.hostname), (route) => route.abort());
  if (opts.blockEmulators) {
    await context.route((url) => url.port === "9099" || url.port === "9000", (route) => route.abort("connectionrefused"));
  }
  const page = await context.newPage();
  /** @type {string[]} */
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  return { context, page, requests, pageErrors };
}

/** @param {import("playwright").Page} page */
async function waitStatus(page) {
  const el = page.locator("#fb-status[data-state]");
  await el.waitFor({ timeout: 15000 });
  return {
    state: await el.getAttribute("data-state"),
    uid: await el.getAttribute("data-uid"),
    newIdentity: await el.getAttribute("data-new-identity"),
    errorType: await el.getAttribute("data-error-type"),
    text: (await el.textContent()) ?? "",
  };
}

/** @param {string[]} urls */
function assertNoProduction(urls) {
  for (const u of urls) {
    const { hostname } = new URL(u);
    expect(PROD_HOST.test(hostname), `solicitud a producción: ${u}`).toBe(false);
    expect(LOCAL.has(hostname) || FONTS.test(hostname) || u.startsWith("data:"), `host inesperado: ${u}`).toBe(true);
  }
}

describe("identidad anónima", () => {
  it("E2E-1: se crea una identidad anónima y persiste al recargar", async () => {
    const { context, page, pageErrors } = await openContext();
    await page.goto(APP);
    const first = await waitStatus(page);
    expect(first.state).toBe("ready");
    expect(first.uid).toMatch(/^[A-Za-z0-9]{20,}$/);
    expect(first.newIdentity).toBe("true");
    expect(first.text).toContain("Emulador local");

    await page.reload();
    const second = await waitStatus(page);
    expect(second.state).toBe("ready");
    expect(second.uid).toBe(first.uid);
    expect(second.newIdentity).toBe("false");

    // Cerrar la pestaña y abrir otra en el mismo navegador conserva la identidad.
    await page.close();
    const page2 = await context.newPage();
    await page2.goto(APP);
    expect((await waitStatus(page2)).uid).toBe(first.uid);

    expect(pageErrors).toEqual([]);
    await context.close();
  });

  it("E2E-2: otro navegador (almacenamiento distinto) recibe otra identidad", async () => {
    const a = await openContext();
    const b = await openContext();
    await a.page.goto(APP);
    await b.page.goto(APP);
    const ua = (await waitStatus(a.page)).uid;
    const ub = (await waitStatus(b.page)).uid;
    expect(ua).toBeTruthy();
    expect(ub).toBeTruthy();
    expect(ua).not.toBe(ub);
    await a.context.close();
    await b.context.close();
  });
});

describe("sin conexión a producción", () => {
  it("E2E-3: todas las solicitudes van al propio equipo (ninguna a Firebase real ni al CDN)", async () => {
    const { context, page, requests } = await openContext();
    await page.goto(APP);
    expect((await waitStatus(page)).state).toBe("ready");
    await page.waitForTimeout(1500); // margen para solicitudes tardías
    expect(requests.length).toBeGreaterThan(5);
    assertNoProduction(requests);
    // El SDK se carga desde /vendor, no desde gstatic.
    expect(requests.some((u) => u.includes("/vendor/firebase/13.4.0/firebase-app.js"))).toBe(true);
    // Auth usa el emulador local.
    expect(requests.some((u) => u.startsWith("http://127.0.0.1:9099/"))).toBe(true);
    await context.close();
  });

  it("E2E-4: sin emuladores, falla de forma segura y no intenta producción", async () => {
    const { context, page, requests } = await openContext({ blockEmulators: true });
    await page.goto(APP);
    const s = await waitStatus(page);
    expect(s.state).toBe("error");
    expect(s.errorType).toBe("EmulatorUnavailableError");
    expect(s.text).toContain("Emuladores no disponibles");
    expect(await page.evaluate(() => /** @type {any} */ (window)._fbReady === true)).toBe(false);
    assertNoProduction(requests);

    // Intentar crear sala muestra un mensaje y no hace nada más.
    await page.fill("#h-name", "Prueba");
    await page.click("text=CREAR SALA");
    await expect.poll(() => page.locator("#h-err").textContent()).toContain("Firebase no está disponible");
    await context.close();
  });

  it("E2E-5: servida desde un host que no es local, se niega a arrancar", async () => {
    const { context, page, requests } = await openContext();
    // Simula la app publicada en otro dominio sirviendo los mismos archivos.
    await context.route("http://bingo-prueba.test/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const file = normalize(join(PUBLIC_DIR, path === "/" ? "index.html" : path));
      if (!file.startsWith(PUBLIC_DIR)) return route.abort();
      const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };
      try {
        return route.fulfill({ body: readFileSync(file), contentType: types[/** @type {keyof typeof types} */ (extname(file))] ?? "application/octet-stream" });
      } catch {
        return route.fulfill({ status: 404, body: "" });
      }
    });
    await page.goto("http://bingo-prueba.test/");
    const s = await waitStatus(page);
    expect(s.state).toBe("error");
    expect(s.errorType).toBe("UnsafeConfigError");
    expect(s.text).toContain("solo funciona en este equipo");
    // No intentó contactar emuladores ni producción.
    expect(requests.filter((u) => /:(9099|9000)\//.test(u))).toEqual([]);
    for (const u of requests) expect(PROD_HOST.test(new URL(u).hostname), u).toBe(false);
    await context.close();
  });
});

describe("el cliente no puede alterar el juego", () => {
  it("E2E-6: con el SDK real, las escrituras de juego y el listado de salas se rechazan", async () => {
    const { context, page } = await openContext();
    await page.goto(APP);
    expect((await waitStatus(page)).state).toBe("ready");
    const results = await page.evaluate(async () => {
      const fb = /** @type {any} */ (window)._fb;
      const uid = fb.uid;
      const attempts = {
        crearSala: () => fb.set(fb.ref(fb.db, "rooms/intrusa/meta"), { state: "active", hostUid: uid }),
        autoAgregarseRoster: () => fb.set(fb.ref(fb.db, `rooms/room1/live/roster/${uid}`), "active"),
        porotos: () => fb.set(fb.ref(fb.db, `rooms/room1/live/scores/${uid}`), 99999),
        bolas: () => fb.set(fb.ref(fb.db, "rooms/room1/live/round/called"), [1, 2, 3]),
        premio: () => fb.set(fb.ref(fb.db, "rooms/room1/live/round/prizes/fig1"), { status: "closed" }),
        rol: () => fb.set(fb.ref(fb.db, "rooms/room1/live/host"), { uid, epoch: 99 }),
        carton: () => fb.set(fb.ref(fb.db, `roomPrivate/room1/cards/r0001/${uid}`), [[1]]),
        listarSalas: () => fb.get(fb.ref(fb.db, "rooms")),
        mantenimiento: () => fb.set(fb.ref(fb.db, "config/maintenance"), true),
        modeloAntiguo: () => fb.set(fb.ref(fb.db, "rooms/ABCD/players/x"), { name: "x", balance: 9999 }),
      };
      /** @type {Record<string, string>} */
      const out = {};
      for (const [name, fn] of Object.entries(attempts)) {
        try {
          await fn();
          out[name] = "PERMITIDO";
        } catch (e) {
          out[name] = String(/** @type {Error} */ (e).message);
        }
      }
      return out;
    });
    for (const [name, outcome] of Object.entries(results)) {
      expect(outcome, name).toMatch(/permission.denied/i);
    }
    await context.close();
  });

  it("E2E-7: sin clave de anfitrión; crear y unirse informan que llegan en la entrega 1C", async () => {
    const { context, page } = await openContext();
    await page.goto(APP);
    expect((await waitStatus(page)).state).toBe("ready");
    expect(await page.locator("#m-password, #host-pwd, #pwd-err").count()).toBe(0);
    expect(await page.evaluate(() => typeof (/** @type {any} */ (window).checkPassword))).toBe("undefined");

    await page.click("text=CREAR SALA");
    await expect.poll(() => page.locator("#h-err").textContent()).toContain("Ingresa tu nombre");
    await page.fill("#h-name", "Abuela Rosa");
    await page.click("text=CREAR SALA");
    await expect.poll(() => page.locator("#h-err").textContent()).toContain("entrega 1C");
    await page.click("text=UNIRSE A SALA");
    await expect.poll(() => page.locator("#h-err").textContent()).toContain("Unirse a salas");
    // Ningún modal se abrió.
    expect(await page.locator(".modal-bg.show").count()).toBe(0);
    await context.close();
  });
});
