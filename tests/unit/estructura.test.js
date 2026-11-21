// @ts-check
/**
 * Verificaciones estáticas de la estructura del proyecto (entrega 1A).
 * Protegen contra configuraciones peligrosas: apuntar los emuladores a
 * producción, publicar carpetas equivocadas o abrir la base de datos.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** @param {string} rel */
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));

describe("estructura de Hosting", () => {
  it("los archivos web viven en public/", () => {
    for (const f of ["index.html", "manifest.json", "icon.png", "icon-512.png"]) {
      expect(existsSync(join(ROOT, "public", f)), `public/${f}`).toBe(true);
      expect(existsSync(join(ROOT, f)), `${f} no debe quedar en la raíz`).toBe(false);
    }
  });

  it("firebase.json publica la carpeta public/", () => {
    expect(readJson("firebase.json").hosting.public).toBe("public");
  });

  it("el manifest sigue enlazando íconos existentes", () => {
    const manifest = readJson("public/manifest.json");
    for (const icon of manifest.icons) {
      expect(existsSync(join(ROOT, "public", icon.src)), icon.src).toBe(true);
    }
  });

  it("la copia del núcleo compartido está publicada para el cliente", () => {
    expect(existsSync(join(ROOT, "public", "js", "shared", "bingo-core.js"))).toBe(true);
  });
});

describe("protección de producción", () => {
  it("el proyecto por defecto es un proyecto demo (no toca recursos reales)", () => {
    const rc = readJson(".firebaserc");
    expect(rc.projects.default).toMatch(/^demo-/);
    expect(JSON.stringify(rc)).not.toContain("bingo-familiar-a3587");
  });

  it("los scripts de emuladores fuerzan el proyecto demo", () => {
    const pkg = readJson("package.json");
    expect(pkg.scripts.emulators).toContain("--project demo-bingo-familiar");
    expect(pkg.scripts["test:emulators"]).toContain("--project demo-bingo-familiar");
  });

  it("ningún script de npm despliega", () => {
    const pkg = readJson("package.json");
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      expect(cmd, `script "${name}"`).not.toMatch(/\bdeploy\b/);
    }
  });

  it("los emuladores escuchan solo en 127.0.0.1", () => {
    const { emulators } = readJson("firebase.json");
    for (const [name, cfg] of Object.entries(emulators)) {
      if (cfg && typeof cfg === "object" && "host" in cfg) {
        expect(cfg.host, `emulador ${name}`).toBe("127.0.0.1");
      }
    }
  });

  it("las reglas locales niegan todo (igual que producción hoy)", () => {
    expect(readJson("database.rules.json")).toEqual({ rules: { ".read": false, ".write": false } });
  });
});

describe("modelo recreativo", () => {
  it("el núcleo compartido no menciona mecánicas de dinero", () => {
    const core = readFileSync(join(ROOT, "shared", "bingo-core.js"), "utf8");
    expect(core).not.toMatch(/apuesta|saldo|pozo|recarga/i);
  });
});
