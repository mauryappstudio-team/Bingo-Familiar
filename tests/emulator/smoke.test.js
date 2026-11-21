// @ts-check
/**
 * Prueba de humo de Firebase Emulator Suite (entrega 1A).
 * Requiere los emuladores activos: ejecutar con `npm run test:emulators`.
 *
 * Comprueba que:
 *  - Hosting local sirve la app actual desde public/.
 *  - El emulador de Realtime Database aplica las reglas locales (todo denegado).
 *  - El emulador de Authentication responde.
 * No usa credenciales ni se conecta a producción: todo va a 127.0.0.1.
 */
import { describe, expect, it } from "vitest";

const PROJECT = "demo-bingo-familiar";
const HOSTING = "http://127.0.0.1:5000";
const DATABASE = "http://127.0.0.1:9000";
const AUTH = "http://127.0.0.1:9099";
const NS = `${PROJECT}-default-rtdb`;

describe("Hosting local", () => {
  it("sirve index.html con la app actual", async () => {
    const res = await fetch(`${HOSTING}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Bingo Familiar Chile");
    expect(html).toContain('rel="manifest"');
  });

  it("sirve el manifest y los íconos", async () => {
    for (const path of ["/manifest.json", "/icon.png", "/icon-512.png"]) {
      const res = await fetch(`${HOSTING}${path}`);
      expect(res.status, path).toBe(200);
    }
  });

  it("sirve la copia cliente del núcleo compartido", async () => {
    const res = await fetch(`${HOSTING}/js/shared/bingo-core.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("SCHEMA_VERSION");
  });
});

describe("Realtime Database local", () => {
  it("rechaza lecturas sin autenticación en la raíz", async () => {
    const res = await fetch(`${DATABASE}/.json?ns=${NS}`);
    expect(res.status).toBe(401);
  });

  it("rechaza escrituras sin autenticación", async () => {
    const res = await fetch(`${DATABASE}/sonda.json?ns=${NS}`, {
      method: "PUT",
      body: JSON.stringify({ x: 1 }),
    });
    expect(res.status).toBe(401);
  });
});

describe("Authentication local", () => {
  it("el emulador de Auth responde", async () => {
    const res = await fetch(`${AUTH}/`);
    expect(res.ok).toBe(true);
  });
});
