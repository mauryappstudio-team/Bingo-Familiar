// @ts-check
/**
 * Configuración segura del cliente: la app de desarrollo solo puede apuntar a
 * los emuladores locales del proyecto demo y nunca a producción.
 */
import { describe, expect, it } from "vitest";
import {
  DEV_PROJECT_ID,
  UnsafeConfigError,
  assertSafeConfig,
  isLoopbackHost,
  resolveDevConfig,
} from "../../public/js/firebase-config.js";

const local = { hostname: "127.0.0.1", protocol: "http:" };

describe("resolveDevConfig", () => {
  it("en localhost produce una configuración demo apuntando a 127.0.0.1", () => {
    for (const hostname of ["127.0.0.1", "localhost", "[::1]"]) {
      const cfg = resolveDevConfig({ hostname, protocol: "http:" });
      expect(cfg.firebaseConfig.projectId).toBe(DEV_PROJECT_ID);
      expect(cfg.firebaseConfig.databaseURL).toBe("http://127.0.0.1:9000?ns=demo-bingo-familiar-default-rtdb");
      expect(cfg.emulators.authUrl).toBe("http://127.0.0.1:9099");
    }
  });

  it("se niega a arrancar fuera de este equipo (GitHub Pages, IP de red, dominios)", () => {
    for (const hostname of ["mauryappstudio.github.io", "bingo-familiar-a3587.web.app", "192.168.1.20", "10.0.0.5", "0.0.0.0", "example.com", ""]) {
      expect(() => resolveDevConfig({ hostname, protocol: "https:" }), hostname).toThrow(UnsafeConfigError);
    }
  });

  it("la configuración generada no contiene ningún dominio de servicios reales", () => {
    const s = JSON.stringify(resolveDevConfig(local)).toLowerCase();
    for (const d of ["firebaseio.com", "firebaseapp.com", "googleapis.com", "web.app", "a3587", "aiza"]) {
      expect(s).not.toContain(d);
    }
  });
});

describe("assertSafeConfig", () => {
  const base = () => structuredClone(resolveDevConfig(local));

  it("rechaza proyectos que no sean demo", () => {
    const c = base();
    c.firebaseConfig.projectId = "bingo-familiar-a3587";
    expect(() => assertSafeConfig(c)).toThrow(/demo/);
  });

  it("rechaza URLs de Realtime Database de producción", () => {
    for (const url of ["https://bingo-familiar-a3587-default-rtdb.firebaseio.com", "https://x.firebasedatabase.app", "http://192.168.1.2:9000?ns=x"]) {
      const c = base();
      c.firebaseConfig.databaseURL = url;
      expect(() => assertSafeConfig(c), url).toThrow(UnsafeConfigError);
    }
  });

  it("rechaza https hacia emuladores y hosts no locales para Auth", () => {
    const c = base();
    c.emulators.authUrl = "https://127.0.0.1:9099";
    expect(() => assertSafeConfig(c)).toThrow(UnsafeConfigError);
    const d = base();
    d.emulators.authUrl = "http://identitytoolkit.googleapis.com";
    expect(() => assertSafeConfig(d)).toThrow(UnsafeConfigError);
  });

  it("rechaza configuraciones vacías o inválidas", () => {
    // @ts-expect-error prueba de entrada inválida
    expect(() => assertSafeConfig(null)).toThrow(UnsafeConfigError);
    const c = base();
    c.firebaseConfig.databaseURL = "no es una url";
    expect(() => assertSafeConfig(c)).toThrow(UnsafeConfigError);
  });
});

describe("isLoopbackHost", () => {
  it("solo acepta bucle local", () => {
    expect(isLoopbackHost("LOCALHOST")).toBe(true);
    expect(isLoopbackHost("127.0.0.2")).toBe(false);
    expect(isLoopbackHost("localhost.evil.com")).toBe(false);
  });
});
