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
  isPrivateLanHost,
  resolveDevConfig,
} from "../../public/js/firebase-config.js";

const local = { hostname: "127.0.0.1", protocol: "http:" };

describe("resolveDevConfig", () => {
  it("en localhost produce una configuración demo apuntando a 127.0.0.1", () => {
    for (const hostname of ["127.0.0.1", "localhost", "[::1]"]) {
      const cfg = resolveDevConfig({ hostname, protocol: "http:" });
      expect(cfg.firebaseConfig.projectId).toBe(DEV_PROJECT_ID);
      expect(cfg.firebaseConfig.databaseURL).toBe("http://127.0.0.1:9000?ns=demo-bingo-familiar");
      expect(cfg.emulators.authUrl).toBe("http://127.0.0.1:9099");
      expect(cfg.emulators.functionsUrl).toBe("http://127.0.0.1:5001/demo-bingo-familiar/us-central1");
      expect(cfg.emulators.lan).toBe(false);
    }
  });

  it("en una IP privada de red local apunta a los emuladores de ese mismo equipo", () => {
    for (const hostname of ["192.168.1.20", "10.0.0.5", "172.16.4.9", "172.31.255.1"]) {
      const cfg = resolveDevConfig({ hostname, protocol: "http:" });
      expect(cfg.emulators.lan).toBe(true);
      expect(cfg.firebaseConfig.databaseURL).toBe(`http://${hostname}:9000?ns=demo-bingo-familiar`);
      expect(cfg.emulators.authUrl).toBe(`http://${hostname}:9099`);
      expect(cfg.emulators.functionsUrl).toBe(`http://${hostname}:5001/demo-bingo-familiar/us-central1`);
    }
  });

  it("se niega a arrancar fuera de este equipo o de la red local (GitHub Pages, IP pública, dominios)", () => {
    for (const hostname of ["mauryappstudio.github.io", "bingo-familiar-a3587.web.app", "8.8.8.8", "172.32.0.1", "169.254.1.1", "0.0.0.0", "192.168.1", "192.168.1.300", "example.com", ""]) {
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
    for (const url of ["https://bingo-familiar-a3587-default-rtdb.firebaseio.com", "https://x.firebasedatabase.app", "http://192.168.1.2:9000?ns=x", "http://8.8.8.8:9000?ns=x"]) {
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

describe("red local", () => {
  it("en modo red local no permite apuntar a otro equipo de la red", () => {
    const c = resolveDevConfig({ hostname: "192.168.1.20", protocol: "http:" });
    c.emulators.functionsUrl = "http://192.168.1.99:5001/demo-bingo-familiar/us-central1";
    expect(() => assertSafeConfig(c)).toThrow(UnsafeConfigError);
    const d = resolveDevConfig({ hostname: "192.168.1.20", protocol: "http:" });
    d.emulators.host = "8.8.8.8";
    expect(() => assertSafeConfig(d)).toThrow(UnsafeConfigError);
  });

  it("isPrivateLanHost solo acepta IPv4 privadas (RFC 1918)", () => {
    for (const h of ["10.1.2.3", "172.16.0.1", "172.31.0.1", "192.168.0.10"]) expect(isPrivateLanHost(h), h).toBe(true);
    for (const h of ["11.0.0.1", "172.15.0.1", "172.32.0.1", "192.169.0.1", "127.0.0.1", "localhost", "192.168.0.10.evil.com", "::1"]) {
      expect(isPrivateLanHost(h), h).toBe(false);
    }
  });
});

describe("isLoopbackHost", () => {
  it("solo acepta bucle local", () => {
    expect(isLoopbackHost("LOCALHOST")).toBe(true);
    expect(isLoopbackHost("127.0.0.2")).toBe(false);
    expect(isLoopbackHost("localhost.evil.com")).toBe(false);
  });
});
