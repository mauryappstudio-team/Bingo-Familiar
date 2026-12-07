// @ts-check
/**
 * Juega rondas completas en la demo local con un navegador real y guarda
 * capturas en docs/capturas/ cuando CAPTURAS=1.
 */
import { mkdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { startDemoServer } from "../../scripts/demo-server.mjs";

const PORT = 5179;
const SHOTS = process.env.CAPTURAS === "1";
/** @type {any} */ let server;
/** @type {import("playwright").Browser} */ let browser;

beforeAll(async () => {
  server = await startDemoServer(PORT);
  browser = await chromium.launch();
  if (SHOTS) mkdirSync("docs/capturas", { recursive: true });
});
afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** @param {import("playwright").Page} page @param {string} name */
async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `docs/capturas/${name}.png`, fullPage: true });
}

describe("demo local", () => {
  it("se juega una ronda completa con premios, ventana y marcador (360 px)", async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2 });
    const errors = /** @type {string[]} */ ([]);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/demo.html`);
    await shot(page, "01-inicio-movil");
    await page.fill("#name", "Jugador 01");
    await page.click("#start");
    await expect.poll(() => page.textContent("#phase")).toContain("¡A jugar!");
    // Saca bolas respetando el intervalo, reclamando cuando corresponda.
    for (let i = 0; i < 200; i++) {
      const phase = await page.evaluate(() => /** @type {any} */ (window).__bfDemo.state.live.phase);
      if (phase === "finished") break;
      await page.evaluate(() => {
        const d = /** @type {any} */ (window).__bfDemo;
        for (const t of ["fig1", "fig2", "full"]) {
          const btn = [...document.querySelectorAll("#prizes button")].find((b) => b.getAttribute("aria-label")?.includes(t === "fig1" ? "Figura 1" : t === "fig2" ? "Figura 2" : "Cartón"));
          if (btn && !(/** @type {HTMLButtonElement} */ (btn).disabled)) d.claim("yo", t);
        }
        d.state.live.round.lastCallAt = 0; // acelera la prueba: sin esperar 2 s entre bolas
        d.callBall();
      });
      if (i === 12) await shot(page, "02-juego-movil");
      const win = await page.evaluate(() => [...document.querySelectorAll(".prize.window")].length);
      if (win && SHOTS) await shot(page, "03-ventana-de-reclamo");
      await page.waitForTimeout(win ? 1200 : 30);
    }
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__bfDemo.state.live.phase), { timeout: 30000 }).toBe("finished");
    await shot(page, "04-ronda-terminada");
    const live = await page.evaluate(() => /** @type {any} */ (window).__bfDemo.state.live);
    expect(new Set(live.round.called).size).toBe(live.round.called.length);
    const total = Object.values(/** @type {Record<string, number>} */ (live.scores)).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    // Nueva ronda de un toque conserva los porotos.
    await page.click("#next");
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__bfDemo.state.live.roundKey)).toBe("r0002");
    const after = await page.evaluate(() => /** @type {any} */ (window).__bfDemo.state.live.scores);
    expect(after).toEqual(live.scores);
  });

  it("se ve bien en escritorio (1280 px) con tema cosmético", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
    await page.goto(`http://127.0.0.1:${PORT}/demo.html`);
    await page.selectOption("#theme", "mar");
    await page.click("#start");
    for (let i = 0; i < 20; i++) {
      await page.evaluate(() => {
        const d = /** @type {any} */ (window).__bfDemo;
        d.state.live.round.lastCallAt = 0;
        d.callBall();
      });
    }
    await page.waitForTimeout(700);
    await shot(page, "05-escritorio-tema-mar");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });
});
